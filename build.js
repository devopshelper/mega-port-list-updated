// Static build for GitHub Pages: fetch the relay list, resolve SOCKS hostnames, write docs/.
// Run: SOURCE_URL=<relay list url> node build.js   (Node 18+)
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;

const API = process.env.SOURCE_URL;
const OUT = path.join(__dirname, 'docs');

async function main() {
  if (!API) throw new Error('SOURCE_URL is not set');
  const res = await fetch(API);
  if (!res.ok) throw new Error('source HTTP ' + res.status);
  const nodes = (await res.json()).filter(r => r.socks_name && r.active);
  if (nodes.length < 100) throw new Error(`only ${nodes.length} nodes, refusing to overwrite`);

  let i = 0;
  await Promise.all(Array.from({ length: 25 }, async () => {
    while (i < nodes.length) {
      const r = nodes[i++];
      try { r.resolved = (await dns.resolve4(r.socks_name))[0] || null; } catch { r.resolved = null; }
    }
  }));

  const groups = {};
  for (const r of nodes.filter(r => r.resolved).sort((a, b) => a.hostname.localeCompare(b.hostname)))
    (groups[r.country_code] ||= { cc: r.country_code, country: r.country_name, count: 0, ips: [] }).ips.push({ node: r.hostname, ip: r.resolved });
  const countries = Object.values(groups).map(g => ({ ...g, count: g.ips.length }))
    .sort((a, b) => a.country.localeCompare(b.country));

  const file = path.join(OUT, 'ips.json');
  const old = (() => { try { return JSON.parse(fs.readFileSync(file)); } catch { return null; } })();
  // Keep the old timestamp when nothing changed, so quiet days make no commit.
  const changed = !old || JSON.stringify(old.countries) !== JSON.stringify(countries);
  const data = { updated: changed ? new Date().toISOString() : old.updated, port: 1080, countries };

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  fs.writeFileSync(path.join(OUT, 'ips.txt'), countries.flatMap(c => c.ips.map(x => x.ip)).join('\n') + '\n');
  // Xray / 3x-ui: paste into the "outbounds" array of the Xray config.
  fs.writeFileSync(path.join(OUT, 'xray-outbounds.json'), JSON.stringify(countries.flatMap(c => c.ips.map(x => ({
    tag: x.node, protocol: 'socks', settings: { servers: [{ address: x.ip, port: 1080 }] },
  }))), null, 2));
  fs.writeFileSync(path.join(OUT, 'index.html'),
    fs.readFileSync(path.join(__dirname, 'panel.html'), 'utf8').replace('<script>', '<script>window.STATIC = true;\n'));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

  console.log(`${countries.reduce((a, c) => a + c.count, 0)} ips, ${countries.length} countries, ${nodes.length - nodes.filter(r => r.resolved).length} unresolved, changed=${changed}`);
}

main().catch(e => { console.error(e); process.exit(1); });
