// Companies whose logo monee can ask for, by the names people give their
// recurring items. A name that isn't here never leaves the computer: it keeps
// its letter tile. A name marked with = only counts as the whole title,
// for names that are also everyday words ("Apple", but not "Apple pie class").
const COMPANIES = {
  // watching and listening
  'netflix.com': 'netflix',
  'spotify.com': 'spotify',
  'disneyplus.com': 'disney plus, disney+, disney hotstar',
  'hulu.com': 'hulu',
  'max.com': '=max, hbo, hbo max',
  'primevideo.com': 'prime video',
  'amazon.com': '=amazon, amazon prime, =prime',
  'apple.com': '=apple, apple music, apple tv, apple tv+, apple one, apple arcade, icloud, icloud+, applecare',
  'youtube.com': 'youtube',
  'viu.com': 'viu',
  'iq.com': 'iqiyi',
  'vidio.com': 'vidio',
  'wetv.vip': 'wetv',
  'deezer.com': 'deezer',
  'tidal.com': '=tidal',
  'soundcloud.com': 'soundcloud',
  'audible.com': '=audible',
  'scribd.com': 'scribd',
  'twitch.tv': '=twitch, twitch turbo',
  'patreon.com': 'patreon',
  'nytimes.com': 'new york times, nytimes, nyt',
  'medium.com': '=medium',
  // games
  'xbox.com': 'xbox, game pass',
  'nintendo.com': 'nintendo',
  'steampowered.com': '=steam',
  'discord.com': 'discord',
  // work and apps
  'google.com': '=google, google one, google workspace, google drive',
  'microsoft.com': 'microsoft, office 365, onedrive',
  'dropbox.com': 'dropbox',
  'notion.com': '=notion, notion plus, notion ai',
  'figma.com': 'figma',
  'adobe.com': 'adobe, photoshop, lightroom, creative cloud',
  'canva.com': 'canva',
  'github.com': 'github',
  'openai.com': 'chatgpt, openai',
  'claude.ai': '=claude, claude pro, claude max',
  'slack.com': '=slack',
  'zoom.us': '=zoom, zoom pro',
  'linear.app': '=linear',
  'evernote.com': 'evernote',
  'todoist.com': 'todoist',
  'grammarly.com': 'grammarly',
  'linkedin.com': 'linkedin',
  'x.com': '=x, x premium, twitter',
  'telegram.org': 'telegram',
  '1password.com': '1password',
  'bitwarden.com': 'bitwarden',
  'expressvpn.com': 'expressvpn',
  'proton.me': '=proton, proton mail, protonmail, proton vpn',
  // websites and hosting
  'vercel.com': 'vercel',
  'netlify.com': 'netlify',
  'cloudflare.com': 'cloudflare',
  'digitalocean.com': 'digitalocean, digital ocean',
  'squarespace.com': 'squarespace',
  'wix.com': '=wix',
  'shopify.com': 'shopify',
  'wordpress.com': 'wordpress',
  'mailchimp.com': 'mailchimp',
  // learning and health
  'duolingo.com': 'duolingo',
  'coursera.org': 'coursera',
  'strava.com': 'strava',
  'peloton.com': '=peloton',
  'headspace.com': '=headspace',
  'calm.com': '=calm',
  // phone, internet and power
  'verizon.com': 'verizon',
  'att.com': 'at&t',
  'vodafone.com': 'vodafone',
  'o2.co.uk': '=o2',
  'ee.co.uk': '=ee',
  'telkomsel.com': 'telkomsel',
  'indihome.co.id': 'indihome',
  'xl.co.id': '=xl, xl axiata',
  'im3.id': 'im3, indosat',
  'tri.co.id': '=tri',
  'smartfren.com': 'smartfren',
  'myrepublic.co.id': 'myrepublic',
  'biznetnetworks.com': 'biznet',
  'pln.co.id': 'pln',
  'bpjs-kesehatan.go.id': 'bpjs, bpjs kesehatan',
  // getting around, shopping and money
  'gojek.com': 'gojek, gopay',
  'grab.com': '=grab, grabunlimited, grab unlimited',
  'shopee.co.id': 'shopee',
  'traveloka.com': 'traveloka',
  'uber.com': 'uber, uber one',
  'lyft.com': 'lyft',
  'doordash.com': 'doordash',
  'paypal.com': 'paypal',
  'wise.com': '=wise',
};

const plain = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+&]+/gu, ' ')
    .trim();

const NAMES = Object.entries(COMPANIES).flatMap(([domain, names]) =>
  names.split(', ').map((name) => ({ domain, exact: name.startsWith('='), name: plain(name) })),
);
// the most specific name first
NAMES.sort((a, b) => b.name.length - a.name.length);

export const isCompany = (domain) => Object.hasOwn(COMPANIES, domain);

// "Netflix Premium" → "netflix.com", "Rent" → null
export function companyFor(title) {
  const text = plain(title);
  const found = NAMES.find((n) => (n.exact ? text === n.name : ` ${text} `.includes(` ${n.name} `)));
  return found?.domain ?? null;
}
