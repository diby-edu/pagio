"""Signature numérique et vérification des signatures d'un PDF (outil en ligne de Pagio), avec pyHanko.

Signer :   python3 pdfsign.py sign   entree.pdf sortie.pdf "Nom" "Raison" "Lieu"
Vérifier : python3 pdfsign.py verify entree.pdf            (réponse en JSON sur la sortie standard)

Comme l'application Android : un certificat est créé pour l'occasion, au nom de la personne (signature « auto-signée »).
Elle prouve que le document n'a pas été modifié depuis la signature, mais pas l'identité auprès d'une autorité.
"""
import datetime
import json
import logging
import sys

from asn1crypto import keys as a_keys, x509 as a_x509
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign import signers
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext
from pyhanko_certvalidator.registry import SimpleCertificateStore


def self_signed(name: str):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name[:64] or 'Signataire Pagio'),
                         x509.NameAttribute(NameOID.ORGANIZATION_NAME, 'Signé avec Pagio')])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(minutes=5))
            .not_valid_after(now + datetime.timedelta(days=3650))
            .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False, data_encipherment=False,
                                         key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
            .sign(key, hashes.SHA256()))
    a_cert = a_x509.Certificate.load(cert.public_bytes(serialization.Encoding.DER))
    a_key = a_keys.PrivateKeyInfo.load(key.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return a_cert, a_key


def sign(src: str, dst: str, name: str, reason: str, location: str):
    cert, key = self_signed(name)
    signer = signers.SimpleSigner(signing_cert=cert, signing_key=key, cert_registry=SimpleCertificateStore.from_certs([cert]))
    meta = signers.PdfSignatureMetadata(field_name='SignaturePagio', reason=reason or None, location=location or None, name=name or None)
    with open(src, 'rb') as inf:
        writer = IncrementalPdfFileWriter(inf, strict=False)
        with open(dst, 'wb') as outf:
            signers.sign_pdf(writer, meta, signer=signer, output=outf)


def verify(src: str):
    out = []
    with open(src, 'rb') as inf:
        reader = PdfFileReader(inf, strict=False)
        for sig in reader.embedded_signatures:
            item = {'field': sig.field_name}
            try:
                st = validate_pdf_signature(sig, ValidationContext(allow_fetching=False))
                cert = st.signing_cert
                d = sig.sig_object
                item.update({
                    'intact': bool(st.intact), 'valid': bool(st.valid), 'trusted': bool(st.trusted),
                    'whole_document': st.coverage.name == 'ENTIRE_FILE', 'coverage': st.coverage.name,
                    'signer': cert.subject.native.get('common_name') if cert else None,
                    'issuer': cert.issuer.native.get('common_name') if cert else None,
                    'self_signed': bool(cert and cert.self_signed),
                    'time': st.signer_reported_dt.isoformat() if st.signer_reported_dt else None,
                    'reason': str(d.get('/Reason')) if d.get('/Reason') else None,
                    'location': str(d.get('/Location')) if d.get('/Location') else None,
                })
            except Exception as e:  # signature illisible ou format inconnu
                item.update({'intact': False, 'valid': False, 'error': str(e)[:300]})
            out.append(item)
    print(json.dumps({'signatures': out}, ensure_ascii=False))


if __name__ == '__main__':
    logging.disable(logging.CRITICAL)  # pyHanko signale « certificat auto-signé » : attendu ici, inutile à afficher
    if sys.argv[1] == 'sign':
        sign(sys.argv[2], sys.argv[3], *(sys.argv[4:7] + [''] * (3 - len(sys.argv[4:7]))))
    elif sys.argv[1] == 'verify':
        verify(sys.argv[2])
    else:
        sys.exit('usage : sign|verify')
