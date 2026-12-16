// Public release assets only. Shared by build-time generation and Pages Functions.
export const RELEASE_REPO = 'Demisse233/LimitRSS_Releases';
export const CNB_BASE = 'https://cnb.cool/limitrss/limitrss-downloads/-/releases';
export const PLATFORM_VARIANTS = {
  mac: { arm64: 'mac-arm64', x86_64: 'mac-x86_64' },
  windows: { x64: 'windows-x64', arm64: 'windows-arm64' },
};
const suffixes = {
  'mac-arm64': 'macOS-arm64.dmg', 'mac-x86_64': 'macOS-x86_64.dmg',
  'windows-x64': 'Windows-x64.exe', 'windows-arm64': 'Windows-arm64.exe',
  ios: 'iOS.ipa', android: 'Android.apk', harmony: 'Harmony.hap',
};
function availableVersions(releases, isUploaded) {
  const versions = {};
  for (const release of releases) {
    if (release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(release.tag_name)) continue;
    const version = release.tag_name.slice(1);
    const files = {};
    for (const [key, suffix] of Object.entries(suffixes)) {
      const name = `LimitRSS-${version}-${suffix}`;
      const asset = release.assets?.find(a => a.name === name && a.size > 0 && isUploaded(a));
      if (asset) files[key] = name;
    }
    // Backward-compatible defaults; architecture-specific entries remain available.
    if (files['mac-arm64']) files.mac = files['mac-arm64'];
    if (files['windows-x64']) files.windows = files['windows-x64'];
    if (Object.keys(files).length) versions[version] = files;
  }
  return versions;
}

export function releaseManifest(releases, now = new Date(), cnbReleases = [], previous) {
  const github = releases == null
    ? previous?.providers?.github ?? previous?.versions ?? {}
    : availableVersions(releases, asset => asset.state === 'uploaded');
  const cnb = cnbReleases == null
    ? previous?.providers?.cnb ?? {}
    : availableVersions(cnbReleases, asset => Boolean(asset.browser_download_url));
  const versions = Object.fromEntries([...new Set([...Object.keys(github), ...Object.keys(cnb)])].sort((a, b) => {
    const left = a.split('.').map(Number), right = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return right[i] - left[i];
    return 0;
  }).map(version => [version, {...github[version], ...cnb[version]}]));
  return { repo: RELEASE_REPO, generatedAt: now.toISOString(), versions, providers: {github, cnb} };
}

export function fetchReleaseSources(githubRepo = RELEASE_REPO) {
  async function fetchReleases(url, accept) {
    const response = await fetch(url, {headers: {Accept: accept, 'User-Agent': 'LimitRSS-downloads'}, signal: AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const releases = await response.json();
    if (!Array.isArray(releases)) throw new Error('Invalid release list');
    return releases;
  }
  return Promise.allSettled([
    fetchReleases(`https://api.github.com/repos/${githubRepo}/releases?per_page=100`, 'application/vnd.github+json'),
    fetchReleases(CNB_BASE, 'application/vnd.cnb.api+json'),
  ]);
}

export function releasePageForVersion(manifest, version) {
  return manifest.providers?.cnb?.[version]
    ? `${CNB_BASE}/tag/v${version}`
    : `https://github.com/${manifest.repo || RELEASE_REPO}/releases/tag/v${version}`;
}
export function resolvePackage(manifest, platform, arch) {
  const key = arch ? PLATFORM_VARIANTS[platform]?.[arch] : platform;
  if (!key) return null;
  for (const [version, files] of Object.entries(manifest.versions || {})) {
    const fileName = files[key];
    if (!fileName) continue;
    const githubBase = `https://github.com/${manifest.repo || RELEASE_REPO}/releases`;
    const cnb = manifest.providers?.cnb?.[version]?.[key] === fileName;
    const base = cnb ? CNB_BASE : githubBase;
    return {version, fileName, url: `${base}/download/v${version}/${fileName}`,
      releasePage: `${base}/tag/v${version}`,
      ...(cnb && manifest.providers?.github?.[version]?.[key] === fileName
        ? {fallbackUrl: `${githubBase}/download/v${version}/${fileName}`} : {})};
  }
  return null;
}

export function cnbWindowsInstallerUrl(manifest, fileName) {
  const match = /^LimitRSS-(\d+\.\d+\.\d+)-Windows-(x64|arm64)\.exe$/.exec(fileName);
  if (!match) return null;
  const [, version, arch] = match;
  if (manifest.providers?.cnb?.[version]?.[PLATFORM_VARIANTS.windows[arch]] !== fileName) return null;
  return `${CNB_BASE}/download/v${version}/${fileName}`;
}
