/* Gera src/components/icons/iconPaths.ts a partir de react-icons (Material Icons, Apache 2.0; Simple Icons, CC0).
   Uso: NODE_PATH=<node_modules com react, react-dom, react-icons> node scripts/genicons.js */
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const md = require('react-icons/md'), si = require('react-icons/si');
const M = {home:'Home',package:'Inventory2',chart:'BarChart',bulb:'Lightbulb',spark:'AutoAwesome',back:'ArrowBack',more:'MoreVert',add:'Add',schedule:'Schedule',bell:'Notifications',sms:'Sms',data:'DataUsage',settings:'Settings',search:'Search',close:'Close',check:'Check',share:'Share',trendUp:'TrendingUp',trendDown:'TrendingDown',savings:'Savings',moon:'Bedtime',balance:'Balance',lock:'Lock',shield:'VerifiedUser',send:'Send',calendar:'CalendarToday',signal:'SignalCellularAlt',battery:'BatteryFull',edit:'Edit',copy:'ContentCopy',expand:'ExpandMore',chevronRight:'ChevronRight',mic:'Mic',history:'History',tune:'Tune',alarm:'Alarm',info:'Info',snooze:'Snooze',forward:'ArrowForward',batterySaver:'BatterySaver',dialpad:'Dialpad',stats:'QueryStats',layers:'Layers',hourglass:'HourglassTop',paste:'ContentPaste',event:'Event',checkCircle:'CheckCircle',update:'SystemUpdate',movie:'Movie',photos:'PhotoLibrary',sim:'SimCard',list:'ListAlt',refresh:'Refresh',sort:'Sort',undo:'Undo',error:'ErrorOutline',person:'Person',palette:'Palette',language:'Language',darkMode:'DarkMode',lightMode:'LightMode',autoMode:'BrightnessAuto',download:'Download',delete:'Delete',openInNew:'OpenInNew',help:'HelpOutline',feedback:'Feedback',policy:'Policy',star:'Star',contrast:'Contrast',textFields:'TextFields',cloudDone:'CloudDone',storage:'Storage',key:'Key',apps:'Apps',notificationsActive:'NotificationsActive',privacy:'PrivacyTip',grid:'GridView',restart:'RestartAlt',phone:'Smartphone',hub:'Hub',cloudOff:'CloudOff',logout:'Logout',visibility:'Visibility',visibilityOff:'VisibilityOff',devices:'Devices',password:'Password',sync:'Sync',edit2:'EditCalendar'};
const inner = (C) => renderToStaticMarkup(React.createElement(C, {}));
function paths(svg) {
  const out = []; const re = /<(path|circle|rect)\b([^>]*)\/?>/g; let m;
  while ((m = re.exec(svg))) {
    const a = m[2]; if (/fill="none"/.test(a)) continue;
    if (m[1] === 'circle') { const g = (n) => +(a.match(new RegExp('\\b' + n + '="([^"]+)"')) || [0, 0])[1]; const cx = g('cx'), cy = g('cy'), r = g('r'); out.push(`M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`); continue; }
    if (m[1] !== 'path') { out.push('!' + m[0]); continue; }
    const d = a.match(/\bd="([^"]+)"/); if (d && !/^M0 0h24v24H0(V0)?z$/i.test(d[1])) out.push(d[1]);
  }
  return out;
}
const out = {}, bad = [];
for (const [k, n] of Object.entries(M)) { const o = md['MdOutline' + n] || md['Md' + n], f = md['Md' + n]; if (!o || !f) { bad.push(n); continue; } const po = paths(inner(o)), pf = paths(inner(f)); if ([...po, ...pf].some((p) => p.startsWith('!'))) bad.push('shape:' + n); out[k] = { o: po, f: pf }; }
// Ícone próprio (chama: pico de consumo / poupança), desenhado à mão.
out.flame = { o: ['M12 2c.5 3.2 5.5 5.8 6 11.2A6 6 0 0 1 6 14c0-2.2 1-3.9 2.4-5.4.2 1.4.8 2.4 1.8 3C9.9 8.4 10.6 4.8 12 2z'], f: ['M12 2c.5 3.2 5.5 5.8 6 11.2A6 6 0 0 1 6 14c0-2.2 1-3.9 2.4-5.4.2 1.4.8 2.4 1.8 3C9.9 8.4 10.6 4.8 12 2z'] };
const B = { tiktok: 'SiTiktok', youtube: 'SiYoutube', whatsapp: 'SiWhatsapp', instagram: 'SiInstagram', gmail: 'SiGmail', telegram: 'SiTelegram', google: 'SiGoogle', facebook: 'SiFacebook' };
const br = {}; for (const [k, c] of Object.entries(B)) br[k] = paths(inner(si[c]));
let ts = '/* Gerado por scripts/genicons.js — não editar. Material Icons (Apache 2.0) e Simple Icons (CC0). viewBox 0 0 24 24. */\n';
ts += 'export const ICON_PATHS = ' + JSON.stringify(out, null, 0).replace(/\],"/g, '],\n  "') + ' as const;\n\nexport type IconName = keyof typeof ICON_PATHS;\n\n';
ts += 'export const BRAND_PATHS = ' + JSON.stringify(br) + ' as const;\n\nexport type BrandName = keyof typeof BRAND_PATHS;\n';
require('fs').writeFileSync(__dirname + '/../src/components/icons/iconPaths.ts', ts);
console.log(Object.keys(out).length, 'icons', Object.keys(br).length, 'brands', 'bad:', bad.join(','));
