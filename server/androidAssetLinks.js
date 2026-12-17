// Digital Asset Links for the Android app (the TWA that wraps this site).
//
// Chrome hides the address bar in the app only when this file names the app's package and the
// exact SHA-256 fingerprint of the certificate the APK was signed with. One JSON file is the
// source of truth (server/assetlinks.json): when a real fingerprint arrives, it replaces the
// placeholder there, and that is the whole change.
//
// Until then this answers 404 with a plain explanation instead of serving a file that looks
// valid. A wrong or placeholder fingerprint does not produce an error anywhere in the browser:
// it just silently leaves the address bar visible, which is the worst way to find out.

const fs = require('fs');
const path = require('path');

const ASSET_LINKS_FILE = path.join(__dirname, 'assetlinks.json');
const PLACEHOLDER = /^__.*__$/;
// A real fingerprint is 32 colon-separated hex bytes, uppercase by convention.
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i;

const readAssetLinks = () => JSON.parse(fs.readFileSync(ASSET_LINKS_FILE, 'utf8'));

const fingerprintsOf = (entries) => (Array.isArray(entries) ? entries : [])
  .flatMap((entry) => (entry && entry.target && Array.isArray(entry.target.sha256_cert_fingerprints)
    ? entry.target.sha256_cert_fingerprints
    : []));

// Everything the app needs before this file is worth serving: a package name and at least one
// real fingerprint.
const evaluateAssetLinks = (entries) => {
  const fingerprints = fingerprintsOf(entries);
  const real = fingerprints.filter((value) => typeof value === 'string' && FINGERPRINT.test(value.trim()));
  const packageName = (entries[0] && entries[0].target && entries[0].target.package_name) || '';
  if (!packageName) return { ready: false, reason: 'No package_name in server/assetlinks.json.', entries };
  if (fingerprints.some((value) => PLACEHOLDER.test(String(value).trim()))) {
    return { ready: false, reason: 'server/assetlinks.json still holds the placeholder instead of the signing certificate fingerprint.', entries };
  }
  if (real.length === 0) {
    return { ready: false, reason: 'The fingerprint in server/assetlinks.json is not a SHA-256 certificate fingerprint (32 colon-separated hex bytes).', entries };
  }
  return { ready: true, reason: '', entries };
};

const assetLinksStatus = () => {
  let entries;
  try {
    entries = readAssetLinks();
  } catch (error) {
    return { ready: false, reason: 'server/assetlinks.json could not be read.', entries: [] };
  }
  return evaluateAssetLinks(entries);
};

function registerAndroidAssetLinks(app) {
  app.get('/.well-known/assetlinks.json', (req, res) => {
    const status = assetLinksStatus();
    if (!status.ready) {
      return res.status(404).json({
        error: 'assetlinks.json is not ready',
        detail: status.reason,
        fix: 'Put the SHA-256 fingerprint PWABuilder shows into server/assetlinks.json and deploy.'
      });
    }
    res.set('Content-Type', 'application/json');
    res.set('Cache-Control', 'public, max-age=300');
    return res.status(200).send(JSON.stringify(status.entries, null, 2));
  });
}

module.exports = { registerAndroidAssetLinks, assetLinksStatus, evaluateAssetLinks, ASSET_LINKS_FILE };
