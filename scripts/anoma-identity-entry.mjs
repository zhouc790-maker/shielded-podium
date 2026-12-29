// Browser bundle entry for the AnomaPay identity layer.
// Bundles ONLY the identity surface of the official SDK
// (@anomaorg/anoma-app-sdk@2.0.1, Apache-2.0) — keyring creation,
// Pay Address encoding/validation — into app/anoma-identity.bundle.js.
// Shielded settlement execution is NOT in this bundle: it needs
// AnomaPay backend credentials issued by Heliax and stays fail-soft
// (see app/anomapay.js). Rebuild: npm run build:identity
import {
  createUserKeyring,
  extractUserPublicKeys,
  encodePayAddress,
  isValidPayAddress,
  decodePayAddress,
  toUserKeyringJson,
  fromUserKeyringJson,
} from "@anomaorg/anoma-app-sdk";

window.AnomaIdentity = {
  createUserKeyring,
  extractUserPublicKeys,
  encodePayAddress,
  isValidPayAddress,
  decodePayAddress,
  toUserKeyringJson,
  fromUserKeyringJson,
  sdkVersion: "2.0.1",
};
