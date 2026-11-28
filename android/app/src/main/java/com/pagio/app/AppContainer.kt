package com.pagio.app

import android.app.Application
import android.content.Context
import com.pagio.ai.AiProviders
import com.pagio.ai.DocumentAssistant
import com.pagio.ai.LanguageDetector
import com.pagio.ai.OcrService
import com.pagio.ai.OnDeviceTranslator
import com.pagio.app.data.HistoryDb
import com.pagio.app.data.SettingsStore
import com.pagio.app.data.Workspace
import com.pagio.cloud.Account
import com.pagio.cloud.BackendException
import com.pagio.cloud.PagioBackend
import com.pagio.cloud.RemoteConfig
import com.pagio.engine.PagioEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.util.Collections
import com.pagio.app.data.CrashReporter

class PagioApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        CrashReporter.install(this, BuildConfig.VERSION_NAME)
        PagioEngine.init(this)
        container = AppContainer(this)
        container.start()
    }
}

val Context.container: AppContainer get() = (applicationContext as PagioApp).container

enum class ServerState { UNKNOWN, ONLINE, OFFLINE, NOT_CONFIGURED }

/** Dépendances partagées de l'application (injection manuelle, simple et lisible). */
class AppContainer(val context: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val settings = SettingsStore(context)
    val history = HistoryDb(context)
    val workspace = Workspace(context)
    val backend = PagioBackend(BuildConfig.DEFAULT_SERVER_URL)
    val ocr by lazy { OcrService() }
    val languages by lazy { LanguageDetector() }
    val translator by lazy { OnDeviceTranslator() }

    private val _config = MutableStateFlow(RemoteConfig())
    val config: StateFlow<RemoteConfig> = _config
    private val _account = MutableStateFlow<Account?>(null)
    val account: StateFlow<Account?> = _account
    private val _server = MutableStateFlow(ServerState.UNKNOWN)
    val server: StateFlow<ServerState> = _server

    // Statistiques en attente : dans un fichier, pour survivre à l'absence de réseau et à la fermeture de l'application.
    private val pendingEvents = com.pagio.app.data.EventQueue(java.io.File(context.filesDir, "statistiques-en-attente.jsonl"))
    private val flushLock = kotlinx.coroutines.sync.Mutex()
    @Volatile private var lastServerTry = 0L

    fun start() {
        scope.launch {
            history.refresh()
            workspace.cleanTemp(olderThanMs = 6 * 3600_000L) // restes d'une session interrompue
            settings.cachedRemoteConfig()?.let { runCatching { _config.value = RemoteConfig.parse(JSONObject(it), 0) } }
            refreshServer()
            // Plantage lors de la session précédente : remonté avec les statistiques d'usage.
            CrashReporter.takePending(context)?.let { r ->
                track("app_crash", r.keys().asSequence().associateWith { k -> r.get(k) } + ("ok" to false))
            }
            track("app_open", com.pagio.app.data.DeviceInfo.describe(context))
        }
        // Retour du réseau : on reprend contact avec le serveur, ce qui envoie les statistiques gardées hors connexion.
        runCatching {
            val cm = context.getSystemService(android.net.ConnectivityManager::class.java)
            cm.registerDefaultNetworkCallback(object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) {
                    if (_server.value != ServerState.ONLINE || pendingEvents.size() > 0) scope.launch { refreshServer() }
                }
            })
        }
    }

    suspend fun refreshServer() {
        val s = settings.current()
        backend.baseUrl = s.serverUrl
        backend.token = settings.token()
        if (s.serverUrl.isBlank()) { _server.value = ServerState.NOT_CONFIGURED; return }
        try {
            val cfg = backend.config(BuildConfig.VERSION_CODE)
            _config.value = cfg
            _server.value = ServerState.ONLINE
            settings.cacheRemoteConfig(rawConfig(cfg))
            if (backend.token != null) {
                _account.value = try { backend.me() } catch (e: BackendException) {
                    if (e.status == 401) { settings.setToken(null); backend.token = null }
                    null
                }
            }
            flushEvents()
        } catch (e: BackendException) {
            _server.value = ServerState.OFFLINE
        }
    }

    private fun rawConfig(c: RemoteConfig): String {
        // On ne conserve que ce qui sert hors ligne (outils désactivés, quotas, annonce).
        val tools = JSONObject()
        c.tools.forEach { (k, v) -> tools.put(k, JSONObject().put("enabled", v.enabled).put("premium", v.premium).put("max_files", v.maxFiles).put("max_mb", v.maxMb)
            .put("daily_free", v.dailyFree).put("max_pages", v.maxPages).put("pdf_premium", v.pdfPremium)) }
        fun lim(l: com.pagio.cloud.PlanLimits) = JSONObject().put("daily_tasks", l.dailyTasks).put("max_files", l.maxFiles).put("max_mb", l.maxMb).put("ai_credits", l.aiCredits)
        return JSONObject().put("tools", tools).put("announcement", c.announcement).put("announcement_level", c.announcementLevel)
            .put("min_version_code", c.minVersionCode).put("latest_version_name", c.latestVersionName).put("update_url", c.updateUrl).put("release_notes", c.releaseNotes)
            .put("plans", JSONObject().put("free", lim(c.freeLimits)).put("premium", lim(c.premiumLimits)))
            .put("ai_enabled", c.aiEnabled).put("server_conversion", c.serverConversion).put("support_email", c.supportEmail)
            .put("prices", JSONObject().put("currency", c.prices.currency).put("week", c.prices.week).put("month", c.prices.month).put("year", c.prices.year)
                .put("ai_pack_credits", c.prices.aiPackCredits).put("ai_pack_price", c.prices.aiPackPrice).put("premium_ai_credits", c.prices.premiumAiCredits))
            .put("intro", JSONObject().apply { c.intro.forEach { (l, s) -> put(l, org.json.JSONArray(s.map { JSONObject().put("t", it.first).put("d", it.second) })) } }).toString()
    }

    suspend fun login(email: String, password: String, register: Boolean, name: String = ""): Account {
        backend.baseUrl = settings.current().serverUrl
        val acc = if (register) backend.register(email, password, name) else backend.login(email, password)
        settings.setToken(backend.token)
        _account.value = acc
        return acc
    }

    suspend fun logout() { settings.setToken(null); backend.token = null; _account.value = null }

    suspend fun reloadAccount() { if (backend.token != null) runCatching { _account.value = backend.me() } }

    suspend fun deleteAccount() { backend.deleteAccount(); logout() }

    // --- Offre gratuite : limite quotidienne par outil (réglée dans le tableau de bord, Outils et limites) -------------

    private val isPremium get() = account.value?.isPremium == true

    /**
     * Vérifiée AVANT d'ouvrir un outil ou de lancer une opération, jamais en plein travail. Renvoie le message à afficher
     * si la limite gratuite du jour est atteinte pour cet outil, sinon null. Le Premium n'est jamais limité.
     */
    suspend fun freeLimitMessage(toolId: String): String? {
        if (isPremium) return null
        val limit = config.value.tool(toolId).dailyFree
        if (limit <= 0 || settings.toolUsesToday(toolId) < limit) return null
        track("limit_reached", mapOf("tool" to toolId, "limit" to limit))
        return if (toolId == "scan") context.getString(R.string.limit_scan, limit) else context.getString(R.string.limit_tool, limit)
    }

    /** Une utilisation réussie (pour le scanner : un document enregistré). */
    suspend fun recordToolUse(toolId: String) { settings.incrementToolUse(toolId) }

    /** Pages maximum par scan pour cet utilisateur (0 = illimité). */
    fun scanPageLimit(): Int = if (isPremium) 0 else config.value.tool("scan").maxPages

    /** Scan en PDF : (réservé au Premium ? , autorisé pour cet utilisateur ?). Sinon les pages sont enregistrées en JPG. */
    fun scanPdfAccess(): Pair<Boolean, Boolean> = config.value.tool("scan").pdfPremium.let { it to (!it || isPremium) }

    /** Assistant IA selon les réglages (clé personnelle) ou les crédits du serveur Pagio. */
    suspend fun assistant(): DocumentAssistant {
        val s = settings.current()
        val provider = AiProviders.create(s.ai, s.serverUrl, settings.token())
        return DocumentAssistant(provider)
    }

    /**
     * Statistiques d'usage (prévues dans les conditions d'utilisation, depuis la 2.2.0) : outils utilisés, durées, erreurs,
     * appareil. Jamais le contenu ni le nom des documents. Liées au compte quand l'utilisateur est connecté.
     */
    fun track(name: String, props: Map<String, Any?> = emptyMap()) {
        scope.launch {
            val o = JSONObject().put("name", name).put("ts", System.currentTimeMillis())
            val p = JSONObject(); props.forEach { (k, v) -> p.put(k, v) }
            o.put("props", p)
            pendingEvents.add(o)
            if (_server.value != ServerState.ONLINE) {
                // Hors connexion : nouvel essai au plus toutes les 2 minutes (le retour du réseau déclenche aussi un essai).
                if (System.currentTimeMillis() - lastServerTry > 120_000) { lastServerTry = System.currentTimeMillis(); refreshServer() }
            } else if (pendingEvents.size() >= 10 || name == "app_open") flushEvents()
        }
    }

    /** Envoie les statistiques en attente, par lots de 200, dans l'ordre ; ne retire un lot qu'une fois reçu par le serveur. */
    suspend fun flushEvents() {
        if (_server.value != ServerState.ONLINE) return
        flushLock.withLock {
            repeat(30) {
                val batch = pendingEvents.peek(200)
                if (batch.isEmpty()) return
                val sent = runCatching { backend.sendEvents(settings.ensureDeviceId(), BuildConfig.VERSION_NAME, batch) }.isSuccess
                if (!sent) return
                pendingEvents.drop(batch.size)
            }
        }
    }
}
