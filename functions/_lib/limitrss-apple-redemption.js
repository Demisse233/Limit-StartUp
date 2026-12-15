import 'reflect-metadata';
import {BasicConstraintsExtension, X509Certificate} from '@peculiar/x509';

const appleRootG3 = '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179';
const decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const json = value => JSON.parse(new TextDecoder().decode(decode(value)));

// The fresh App Store Server API lookup determines eligibility and revocation.
// This second check proves that the caller has Apple's signed transaction,
// since transaction IDs alone do not prove possession of an unbound purchase.
export async function verifyOfferCodeProof(proof, transactionId, originalId, environment, bundleId, productId) {
  try {
    if (typeof proof !== 'string' || proof.length > 32768) return false;
    const parts = proof.split('.');
    if (parts.length !== 3) return false;
    const [header, payload, signature] = parts;
    const {alg, x5c} = json(header);
    if (alg !== 'ES256' || !Array.isArray(x5c) || x5c.length !== 3) return false;
    const tx = json(payload);
    if (tx.transactionId !== transactionId || tx.originalTransactionId !== originalId ||
        tx.environment !== environment || tx.bundleId !== bundleId || tx.productId !== productId ||
        tx.offerType !== 3 || tx.inAppOwnershipType !== 'PURCHASED' ||
        !Number.isSafeInteger(tx.signedDate) || tx.signedDate > Date.now() + 300000) return false;

    const certs = x5c.map(raw => new X509Certificate(raw));
    const [leaf, intermediate, root] = certs;
    const fingerprint = new Uint8Array(await crypto.subtle.digest('SHA-256', root.rawData));
    if (Array.from(fingerprint, byte => byte.toString(16).padStart(2, '0')).join('') !== appleRootG3) return false;
    const date = new Date(tx.signedDate);
    if (certs.some(cert => date < cert.notBefore || date > cert.notAfter) ||
        leaf.issuer !== intermediate.subject || intermediate.issuer !== root.subject ||
        !intermediate.getExtension(BasicConstraintsExtension)?.ca ||
        !leaf.getExtension('1.2.840.113635.100.6.11.1') ||
        !intermediate.getExtension('1.2.840.113635.100.6.2.1') ||
        !await intermediate.verify({publicKey:root.publicKey, date}) ||
        !await leaf.verify({publicKey:intermediate.publicKey, date})) return false;
    const key = await leaf.publicKey.export({name:'ECDSA', namedCurve:'P-256'}, ['verify']);
    return await crypto.subtle.verify(
      {name:'ECDSA', hash:'SHA-256'}, key, decode(signature), new TextEncoder().encode(header + '.' + payload),
    );
  } catch {
    return false;
  }
}
