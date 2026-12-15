// Stack Duel (/duel/, /en/duel/): an original trading-card duel against a
// simple AI or a friend online, plus step-by-step lessons that teach how a
// TCG turn works (life points, phases, summoning, tributes, battle, spells
// and traps). Plain JS; the online mode lazy-loads the vendored PeerJS
// library. Lesson progress and win/loss count are kept in localStorage
// (prefix "duel:") on this device only.
//
// Online mode is peer-to-peer lockstep: both browsers run this same engine
// from one shared random seed, each with itself as player 0. Every action is
// sent as indexes from the sender's point of view and replayed on the other
// side as player 1, so both boards stay identical without a game server.
(function () {
  'use strict';

  var root = document.getElementById('dl');
  if (!root) return;

  var EN = (document.documentElement.lang || '').slice(0, 2) === 'en';
  function tr(id, en) { return EN ? en : id; }
  function L(x) { return Array.isArray(x) ? (EN ? x[1] : x[0]) : x; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('duel:' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('duel:' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  // Seeded generator for online duels: both peers must draw the same numbers.
  function mulberry(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rnd() { return S && S.rng ? S.rng() : Math.random(); }
  function shuffle(a, r) {
    a = a.slice();
    r = r || Math.random;
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fast = !!store.get('fast', false);
  // A pause started under one duel never resolves once the player has left it,
  // so an AI turn or lesson script still running for an old duel just stops.
  function pause(ms) {
    var g = S;
    var t = S && S.sim ? 0 : reduceMotion ? Math.min(ms, 150) : (fast ? ms * 0.45 : ms);
    return new Promise(function (r) { setTimeout(function () { if (S === g) r(); }, t); });
  }

  // ---------- cards ----------
  var ART = {
    cron: '<path d="M5 9V4l4 3h6l4-3v5"/><path d="M5 9c0 6 3 10 7 10s7-4 7-10"/><circle cx="9.5" cy="12" r=".8"/><circle cx="14.5" cy="12" r=".8"/><path d="M11 15h2l-1 1z"/>',
    ping: '<circle cx="12" cy="12" r="1.5"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
    zombie: '<path d="M6 20v-9a6 6 0 0 1 12 0v9l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z"/><circle cx="10" cy="11" r="1"/><circle cx="14" cy="11" r="1"/>',
    cache: '<path d="M4 4l4 6h8l4-6-1 9-7 7-7-7z"/><circle cx="9.5" cy="13" r=".8"/><circle cx="14.5" cy="13" r=".8"/>',
    portguard: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><path d="M9 11h6M12 8v8"/>',
    golem: '<rect x="4" y="6" width="16" height="13" rx="1.5"/><path d="M4 10h16M8 10v9M12 10v9M16 10v9"/><path d="M9 3h6"/>',
    hawk: '<path d="M3 12l7-2 4-5 1 5 6 2-6 1-2 6-2-6z"/>',
    patch: '<path d="M14.5 4H20v5.5L10 19.5 4.5 14z"/><path d="M7 12l5 5M3 21l3-3"/>',
    lb: '<circle cx="5" cy="12" r="2"/><path d="M7 12h4M11 12l3-6h5M11 12l3 6h5M11 12h8"/><path d="M17 4l2 2-2 2M17 16l2 2-2 2M17 10l2 2-2 2"/>',
    shell: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10l3 2-3 2M12 15h4"/><path d="M18 1.5v3M16.5 3h3"/>',
    titan: '<rect x="5" y="3" width="14" height="5" rx="1"/><rect x="5" y="9.5" width="14" height="5" rx="1"/><rect x="5" y="16" width="14" height="5" rx="1"/><path d="M8 5.5h.01M8 12h.01M8 18.5h.01M12 5.5h4M12 12h4M12 18.5h4"/>',
    kernel: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/><path d="M12 9.3c1.6 1.1 1.6 2.8 0 5-1.6-2.2-1.6-3.9 0-5z"/>',
    pull: '<path d="M12 3v11M8 10l4 4 4-4"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
    hotfix: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/><path d="M12 10v5M9.5 12.5h5"/>',
    rollback: '<path d="M4 4v5h5"/><path d="M4.5 9A8 8 0 1 1 6 17"/>',
    overclock: '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/>',
    clearcache: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    restore: '<path d="M12 21V10M8 14l4-4 4 4"/><path d="M5 7V4h14v3"/>',
    firewall: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19"/>',
    honeypot: '<path d="M8 4h8M9 4v3c-3 1-4 3.5-4 6.5C5 17 8 20 12 20s7-3 7-6.5c0-3-1-5.5-4-6.5V4"/><path d="M8 12c1.5 1 6.5 1 8 0"/>',
    breaker: '<rect x="3" y="9" width="18" height="8" rx="4"/><circle cx="8" cy="13" r="2.5"/><path d="M15 2.5l-2 3h3l-2 3"/>',
    lograt: '<path d="M4 15c0-4 3-7 7-7 3.5 0 6 2 7 5l2 1-2 1c-1 2-3.5 3-7 3H6"/><circle cx="16" cy="12" r=".8"/><path d="M6 18c-2 0-3 1-3 2M9 8l-1-3M13 8l1-3"/>',
    canary: '<path d="M7 18c-1-4 0-9 5-11 2-.8 4 0 5 1.5L20 9l-3 1c0 4-3 8-8 8z"/><circle cx="15.5" cy="9" r=".8"/><path d="M9 18l-1 3M12 18l1 3"/>',
    sidecar: '<rect x="3" y="7" width="11" height="11" rx="1.5"/><rect x="16" y="10" width="5" height="8" rx="1"/><path d="M14 14h2M6.5 11h4M6.5 14h4"/>',
    pod: '<rect x="3" y="6" width="8" height="12" rx="4"/><rect x="13" y="6" width="8" height="12" rx="4"/><path d="M7 10v4M17 10v4"/>',
    ddos: '<circle cx="6" cy="7" r="2"/><circle cx="18" cy="7" r="2"/><circle cx="6" cy="17" r="2"/><circle cx="18" cy="17" r="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7.5 8.5l2.5 2M16.5 8.5l-2.5 2M7.5 15.5l2.5-2M16.5 15.5l-2.5-2"/>',
    sentinel: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2"/>',
    mesh: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="17" r="2"/><circle cx="19" cy="17" r="2"/><circle cx="12" cy="13" r="2"/><path d="M12 7v4M6.5 15.5l4-1.5M17.5 15.5l-4-1.5M6 15l5-8.5M18 15l-5-8.5M7 17h10"/>',
    mainframe: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M4 8h16M4 13h16M7 5.5h.01M7 10.5h.01M7 15.5h.01M11 17h6M11 18.5h6"/>',
    snapshot: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    autoscale: '<rect x="3" y="14" width="5" height="6" rx="1"/><rect x="10" y="10" width="5" height="10" rx="1"/><path d="M17 20V6M14.5 8.5L17 6l2.5 2.5"/>',
    kill9: '<circle cx="12" cy="12" r="8"/><path d="M12 4v4M12 16v4M4 12h4M16 12h4"/><circle cx="12" cy="12" r="1.5"/>',
    ratelimit: '<path d="M5 18a8 8 0 1 1 14 0"/><path d="M12 13l4-4"/><path d="M8 18h8"/>'
  };

  // k: unit (monster), skrip (spell), jebakan (trap)
  var C = {
    cron: { k: 'unit', lv: 2, atk: 800, def: 600, n: ['Kucing Cron', 'Cron Cat'], tr: 'summon', e: ['Saat di-summon: ambil 1 kartu dari deck.', 'When summoned: draw 1 card.'], f: ['Bangun tepat waktu tiap menit, tiap hari. Belum pernah telat sekali pun.', 'Wakes up right on time, every minute, every day. Never been late once.'] },
    ping: { k: 'unit', lv: 3, atk: 1200, def: 800, n: ['Bot Ping', 'Ping Bot'], tr: 'summon', e: ['Saat di-summon: buka 1 unit tertutup lawan (tetap di posisi bertahan), jadi kamu tahu isinya.', "When summoned: flip 1 of your opponent's face-down units face-up (it stays in defense), so you can see what it is."], f: ['Selalu bertanya "kamu masih hidup?" ke semua orang.', 'Keeps asking everyone "are you still alive?"'] },
    zombie: { k: 'unit', lv: 3, atk: 1400, def: 500, n: ['Proses Zombie', 'Zombie Process'], tr: 'destroy', e: ['Saat hancur: lawan kena 500 damage.', 'When destroyed: your opponent takes 500 damage.'], f: ['Sudah selesai, tapi entah kenapa masih ada di daftar.', 'It already finished, yet somehow it is still on the list.'] },
    cache: { k: 'unit', lv: 3, atk: 1300, def: 1100, n: ['Rubah Cache', 'Cache Fox'], tr: 'summon', e: ['Saat di-summon: ambil kembali skrip terakhir dari Graveyard kamu ke tangan.', 'When summoned: return the most recent script in your Graveyard to your hand.'], f: ['Lincah dan cepat, tapi kadang ingatannya sudah basi.', 'Quick and nimble, though its memory is sometimes stale.'] },
    portguard: { k: 'unit', lv: 4, atk: 1000, def: 1900, n: ['Penjaga Port', 'Port Guard'], f: ['Berdiri di depan port 22 dan menolak siapa pun tanpa kunci.', 'Stands in front of port 22 and turns away anyone without a key.'] },
    golem: { k: 'unit', lv: 4, atk: 1700, def: 1200, n: ['Golem Kontainer', 'Container Golem'], f: ['Ringan dibawa ke mana-mana, berat kalau sudah menimpa.', 'Light enough to ship anywhere, heavy when it lands on you.'] },
    hawk: { k: 'unit', lv: 4, atk: 1600, def: 1400, n: ['Elang Paket', 'Packet Hawk'], tr: 'pierce', e: ['Tembus: kalau menyerang unit bertahan dan ATK-nya lebih besar dari DEF, lawan tetap kena selisihnya.', 'Piercing: when it attacks a defending unit with ATK higher than its DEF, your opponent still takes the difference.'], f: ['Mengantar paket lewat jalur tercepat, jarang hilang di jalan.', 'Delivers packets by the fastest route and rarely drops one.'] },
    patch: { k: 'unit', lv: 4, atk: 1800, def: 1000, n: ['Ksatria Patch', 'Patch Knight'], tr: 'win', e: ['Setiap menghancurkan unit lawan lewat battle: kamu dapat 500 LP.', "Each time it destroys an opponent's unit in battle: gain 500 LP."], f: ['Datang tiap Selasa membawa perbaikan keamanan.', 'Shows up every Tuesday carrying security fixes.'] },
    lb: { k: 'unit', lv: 5, atk: 2100, def: 2000, n: ['Raksasa Load Balancer', 'Load Balancer Giant'], f: ['Membagi beban serangan ke semua lengannya dengan adil.', 'Spreads every blow fairly across all of its arms.'] },
    shell: { k: 'unit', lv: 6, atk: 2400, def: 1700, n: ['Penyihir Shell', 'Shell Sorcerer'], tr: 'summon', e: ['Saat di-summon: hancurkan 1 kartu acak di zona skrip/jebakan lawan.', "When summoned: destroy 1 random card in your opponent's script/trap zone."], f: ['Satu baris mantranya bisa mengubah seluruh server.', 'One line of its spells can change an entire server.'] },
    titan: { k: 'unit', lv: 7, atk: 2700, def: 2500, n: ['Titan Cluster', 'Cluster Titan'], tr: 'summon', e: ['Saat di-summon: ubah semua unit lawan yang posisi serang jadi posisi bertahan.', "When summoned: switch all of your opponent's attack-position units to defense position."], f: ['Kalau satu badannya jatuh, badan lain langsung menggantikan.', 'When one of its bodies falls, another takes its place at once.'] },
    kernel: { k: 'unit', lv: 8, atk: 3000, def: 2400, n: ['Naga Kernel', 'Kernel Dragon'], tr: 'double', e: ['Bisa menyerang 2 kali di setiap Battle Phase.', 'Can attack twice in each Battle Phase.'], f: ['Penguasa ring 0. Semua proses tunduk padanya.', 'Ruler of ring 0. Every process bows to it.'] },
    pull: { k: 'skrip', fx: 'pull', n: ['git pull', 'git pull'], d: ['Ambil 2 kartu dari deck kamu.', 'Draw 2 cards from your deck.'] },
    hotfix: { k: 'skrip', fx: 'hotfix', n: ['Hotfix', 'Hotfix'], d: ['Tambah 1000 LP kamu.', 'Gain 1000 LP.'] },
    rollback: { k: 'skrip', fx: 'rollback', n: ['Rollback', 'Rollback'], d: ['Pilih 1 unit lawan, hancurkan.', 'Choose 1 of your opponent\'s units and destroy it.'] },
    overclock: { k: 'skrip', fx: 'overclock', n: ['Overclock', 'Overclock'], d: ['Pilih 1 unit kamu yang terbuka: ATK-nya +1000 sampai akhir giliran ini.', 'Choose 1 of your face-up units: it gains 1000 ATK until the end of this turn.'] },
    clearcache: { k: 'skrip', fx: 'clearcache', n: ['Hapus Cache', 'Clear Cache'], d: ['Pilih 1 kartu tertutup di zona skrip/jebakan lawan, hancurkan.', 'Choose 1 face-down card in your opponent\'s script/trap zone and destroy it.'] },
    restore: { k: 'skrip', fx: 'restore', n: ['Restore Backup', 'Restore Backup'], d: ['Panggil 1 unit dari Graveyard kamu ke field dalam posisi serang (Special Summon).', 'Bring 1 unit back from your Graveyard to the field in attack position (Special Summon).'] },
    firewall: { k: 'jebakan', fx: 'firewall', n: ['Firewall', 'Firewall'], d: ['Saat unit lawan menyerang: batalkan serangan itu dan akhiri Battle Phase lawan.', 'When an opponent\'s unit attacks: cancel that attack and end their Battle Phase.'] },
    honeypot: { k: 'jebakan', fx: 'honeypot', n: ['Honeypot', 'Honeypot'], d: ['Saat unit lawan menyerang: hancurkan unit penyerang itu.', 'When an opponent\'s unit attacks: destroy the attacking unit.'] },
    breaker: { k: 'jebakan', fx: 'breaker', n: ['Circuit Breaker', 'Circuit Breaker'], d: ['Saat unit lawan menyerang: ubah semua unit lawan yang posisi serang jadi posisi bertahan.', 'When an opponent\'s unit attacks: switch all of their attack-position units to defense position.'] }
  };
  // Added in the "more cards" update (Dec 2026).
  C.lograt = { k: 'unit', lv: 1, atk: 700, def: 500, n: ['Tikus Log', 'Log Rat'], tr: 'destroy', e: ['Saat hancur: ambil 1 kartu dari deck.', 'When destroyed: draw 1 card.'], f: ['Menggerogoti disk sedikit demi sedikit sampai ada yang sadar.', 'Nibbles away at the disk until someone finally notices.'] };
  C.canary = { k: 'unit', lv: 2, atk: 600, def: 700, n: ['Burung Canary', 'Canary Bird'], tr: 'summon', e: ['Saat di-summon: kamu dapat 500 LP.', 'When summoned: gain 500 LP.'], f: ['Rilis duluan ke 5% pengguna. Kalau dia masih berkicau, aman.', 'Ships first to 5% of users. If it keeps singing, you\'re safe.'] };
  C.sidecar = { k: 'unit', lv: 3, atk: 1200, def: 1600, n: ['Sidecar', 'Sidecar'], f: ['Selalu menempel di samping, mencatat semua yang lewat.', 'Always riding alongside, logging everything that passes.'] };
  C.pod = { k: 'unit', lv: 4, atk: 1500, def: 1500, n: ['Pod Kembar', 'Twin Pod'], f: ['Satu mati, satu lagi langsung dijadwalkan ulang.', 'When one dies, the other is rescheduled right away.'] };
  C.ddos = { k: 'unit', lv: 4, atk: 1900, def: 300, n: ['Gerombolan DDoS', 'DDoS Swarm'], f: ['Ribuan request sekaligus. Kuat menyerang, rapuh kalau diserang balik.', 'Thousands of requests at once. Hits hard, crumbles when hit back.'] };
  C.sentinel = { k: 'unit', lv: 5, atk: 1800, def: 2300, n: ['Sentinel Monitoring', 'Monitoring Sentinel'], f: ['Tidak pernah tidur. Alert-nya juga tidak.', 'Never sleeps. Neither do its alerts.'] };
  C.mesh = { k: 'unit', lv: 6, atk: 2400, def: 2200, n: ['Hydra Service Mesh', 'Service Mesh Hydra'], f: ['Potong satu jalur, lalu lintas pindah ke kepala lain.', 'Cut one route and the traffic flows through another head.'] };
  C.mainframe = { k: 'unit', lv: 8, atk: 2800, def: 3000, n: ['Leviathan Mainframe', 'Mainframe Leviathan'], f: ['Sudah jalan sejak 1987 dan menolak dipensiunkan.', 'Running since 1987 and refusing to retire.'] };
  C.snapshot = { k: 'skrip', fx: 'snapshot', n: ['Snapshot', 'Snapshot'], d: ['Tambah 500 LP kamu, lalu ambil 1 kartu.', 'Gain 500 LP, then draw 1 card.'] };
  C.autoscale = { k: 'skrip', fx: 'autoscale', n: ['Autoscale', 'Autoscale'], d: ['Semua unit kamu yang terbuka ATK +500 sampai akhir giliran ini.', 'All of your face-up units gain 500 ATK until the end of this turn.'] };
  C.kill9 = { k: 'skrip', fx: 'kill9', n: ['kill -9', 'kill -9'], d: ['Pilih 1 unit lawan yang terbuka dengan ATK 1800 atau kurang, hancurkan.', 'Choose 1 face-up opponent unit with 1800 ATK or less and destroy it.'] };
  C.ratelimit = { k: 'jebakan', fx: 'ratelimit', n: ['Rate Limit', 'Rate Limit'], d: ['Saat unit lawan menyerang: batalkan serangan itu dan ubah unit penyerang ke posisi bertahan.', 'When an opponent\'s unit attacks: cancel that attack and switch the attacker to defense position.'] };
  var DECK = ['cron', 'cron', 'ping', 'ping', 'zombie', 'cache', 'cache', 'portguard', 'portguard', 'golem', 'golem',
    'hawk', 'hawk', 'patch', 'patch', 'lb', 'lb', 'shell', 'titan', 'kernel',
    'lograt', 'lograt', 'canary', 'canary', 'sidecar', 'pod', 'pod', 'ddos', 'sentinel', 'mesh', 'mainframe',
    'pull', 'pull', 'hotfix', 'rollback', 'overclock', 'clearcache', 'restore', 'snapshot', 'autoscale', 'kill9',
    'firewall', 'honeypot', 'breaker', 'ratelimit'];
  var KIND = { unit: ['Unit', 'Unit'], skrip: ['Skrip', 'Script'], jebakan: ['Jebakan', 'Trap'] };
  var KIND_ALT = { unit: 'Monster', skrip: 'Spell', jebakan: 'Trap' };
  var PHASES = [['draw', 'Draw'], ['main1', 'Main 1'], ['battle', 'Battle'], ['main2', 'Main 2'], ['end', 'End']];
  var START_LP = 8000, HAND_MAX = 6, ZONES = 5;

  // Server events: one is drawn at the start of every turn in a duel against
  // the AI (from turn 2), so no two turns play quite the same.
  var EVENTS = {
    calm: { w: 3, n: ['Server tenang', 'All quiet'], d: ['Tidak ada kejadian khusus giliran ini.', 'Nothing special happens this turn.'] },
    traffic: { w: 2, n: ['Lonjakan trafik', 'Traffic spike'], d: ['Semua unit di field ATK +500 selama giliran ini.', 'Every unit on the field gets +500 ATK this turn.'] },
    rush: { w: 2, n: ['Jam sibuk', 'Rush hour'], d: ['Pemain giliran ini boleh Normal Summon 2 kali.', 'The turn player may Normal Summon twice.'] },
    deploy: { w: 2, n: ['Hari deploy', 'Deploy day'], d: ['Pemain giliran ini ambil 1 kartu tambahan.', 'The turn player draws 1 extra card.'] },
    patchday: { w: 1, n: ['Patch Tuesday', 'Patch Tuesday'], d: ['Pemain giliran ini dapat 500 LP.', 'The turn player gains 500 LP.'] },
    incident: { w: 2, n: ['Insiden kritis', 'Critical incident'], d: ['Semua damage dari battle jadi 2 kali lipat giliran ini.', 'All battle damage is doubled this turn.'] },
    freeze: { w: 1, n: ['Change freeze', 'Change freeze'], d: ['Tidak ada yang boleh mengaktifkan skrip giliran ini.', 'Nobody may activate scripts this turn.'] },
    audit: { w: 1, n: ['Audit keamanan', 'Security audit'], d: ['Semua kartu tertutup di zona skrip/jebakan kelihatan isinya giliran ini.', 'Every face-down script/trap card is revealed this turn.'] }
  };
  function rollEvent() {
    var bag = [];
    Object.keys(EVENTS).forEach(function (k) { if (k !== S.ev || k === 'calm') for (var i = 0; i < EVENTS[k].w; i++) bag.push(k); });
    return bag[Math.floor(rnd() * bag.length)];
  }
  function ev(k) { return S && S.ev === k; }
  function nsMax() { return ev('rush') ? 2 : 1; }
  function maxAttacks(m) { return C[m.id].tr === 'double' ? 2 : 1; }

  function name(id) { return L(C[id].n); }
  function tribNeed(lv) { return lv >= 7 ? 2 : (lv >= 5 ? 1 : 0); }

  // ---------- state ----------
  var S = null;
  var uidN = 0;
  var view = 'menu';
  function inst(id) { return { uid: ++uidN, id: id }; }
  function emptyZones() { var a = []; for (var i = 0; i < ZONES; i++) a.push(null); return a; }
  function newPlayer(deck) {
    return { lp: START_LP, deck: deck.map(inst), hand: [], mz: emptyZones(), sz: emptyZones(), gy: [], ns: false };
  }
  function newState(mode) {
    S = {
      mode: mode, turn: 0, cur: 0, phase: 'draw', p: [newPlayer([]), newPlayer([])],
      over: null, log: [], sel: null, pend: null, busy: false, fx: [], battleOver: false, ev: null,
      lesson: null, step: 0, help: store.get('help', true), showLog: false
    };
  }
  function online() { return !!S && S.mode === 'online'; }
  function oppName() { return online() ? tr('Lawan', 'Opponent') : 'AI'; }
  function oppLow() { return online() ? tr('lawan', 'opponent') : 'AI'; }
  function oppPoss() { return online() ? 'your opponent\'s' : 'AI\'s'; }
  function who(pi) { return pi === 0 ? tr('Kamu', 'You') : oppName(); }
  function log(msg, pi) {
    S.logN = (S.logN || 0) + 1;
    S.log.unshift({ t: msg, p: pi });
    if (S.log.length > 80) S.log.length = 80;
  }
  function atkOf(m) { return C[m.id].atk + (m.boost || 0) + (ev('traffic') ? 500 : 0); }
  function count(arr) { return arr.filter(Boolean).length; }
  function findUid(pi, uid) {
    var P = S.p[pi], i;
    for (i = 0; i < P.hand.length; i++) if (P.hand[i].uid === uid) return { z: 'h', i: i, c: P.hand[i] };
    for (i = 0; i < ZONES; i++) if (P.mz[i] && P.mz[i].uid === uid) return { z: 'm', i: i, c: P.mz[i] };
    for (i = 0; i < ZONES; i++) if (P.sz[i] && P.sz[i].uid === uid) return { z: 's', i: i, c: P.sz[i] };
    return null;
  }
  function onField(pi, id) { var P = S.p[pi]; for (var i = 0; i < ZONES; i++) if (P.mz[i] && P.mz[i].id === id) return i; return -1; }
  function inGy(pi, id) { return S.p[pi].gy.some(function (c) { return c.id === id; }); }
  function inSz(pi, id) { return S.p[pi].sz.some(function (c) { return c && c.id === id; }); }

  // ---------- rules ----------
  function lose(pi, why) {
    if (S.over) return;
    S.over = { win: 1 - pi, why: why };
    S.pend = null;
    log(why === 'deck' ? tr(who(pi) + ' harus draw tapi deck habis.', who(pi) + ' had to draw from an empty deck.') :
      tr('LP ' + who(pi) + ' habis.', who(pi) + ' ran out of LP.'), pi);
    if ((S.mode === 'duel' && !S.sim) || S.mode === 'online') {
      var key = S.mode === 'online' ? 'ostats' : 'stats';
      var st = store.get(key, { w: 0, l: 0 });
      if (S.over.win === 0) st.w++; else st.l++;
      store.set(key, st);
    }
  }
  function draw(pi, n) {
    var P = S.p[pi];
    for (var k = 0; k < n; k++) {
      if (!P.deck.length) { lose(pi, 'deck'); return false; }
      P.hand.push(P.deck.shift());
    }
    return true;
  }
  function damage(pi, n) {
    if (n <= 0) return;
    S.p[pi].lp = Math.max(0, S.p[pi].lp - n);
    S.fx.push({ k: 'dmg', p: pi, n: -n });
    log(tr(who(pi) + ' kena ' + n + ' damage.', who(pi) + ' take' + (pi ? 's ' : ' ') + n + ' damage.'), pi);
    if (S.p[pi].lp <= 0) lose(pi, 'lp');
  }
  function toGy(pi, c) { S.p[pi].gy.push({ uid: c.uid, id: c.id }); }
  function destroyM(pi, i) {
    var m = S.p[pi].mz[i];
    if (!m) return;
    S.p[pi].mz[i] = null;
    toGy(pi, m);
    S.fx.push({ k: 'boom', p: pi, i: i });
    log(tr(name(m.id) + (pi ? ' milik ' + oppLow() : ' milikmu') + ' hancur, masuk Graveyard.', pi ? (online() ? 'Your opponent\'s ' : 'AI\'s ') + name(m.id) + ' is destroyed and goes to the Graveyard.' : 'Your ' + name(m.id) + ' is destroyed and goes to the Graveyard.'), pi);
    if (m.id === 'lograt' && !S.over && S.p[pi].deck.length) { draw(pi, 1); log('✦ ' + name('lograt') + ': ' + tr(who(pi) + ' ambil 1 kartu.', who(pi) + ' draw' + (pi ? 's' : '') + ' 1 card.'), pi); }
    if (m.id === 'zombie' && !S.over) { log('✦ ' + name('zombie') + ': ' + tr('lawan kena 500 damage.', 'the opponent takes 500 damage.'), pi); damage(1 - pi, 500); }
  }
  function myMain(pi) { return !S.over && S.cur === pi && (S.phase === 'main1' || S.phase === 'main2'); }

  function summonReason(pi, c) {
    var d = C[c.id], P = S.p[pi];
    if (!myMain(pi)) return tr('Summon cuma bisa di Main Phase giliranmu.', 'You can only summon in your own Main Phase.');
    if (P.ns >= nsMax()) return nsMax() > 1 ? tr('Dua jatah Normal Summon (Jam sibuk) sudah terpakai.', 'Both Normal Summons (Rush hour) are used up.') : tr('Normal Summon sudah dipakai giliran ini (jatahnya 1 kali).', 'You already used your one Normal Summon this turn.');
    var need = tribNeed(d.lv);
    if (count(P.mz) < need) return tr('Level ' + d.lv + ' butuh ' + need + ' unit kamu di field sebagai tumbal.', 'Level ' + d.lv + ' needs ' + need + ' of your units on the field as tributes.');
    if (!need && P.mz.indexOf(null) < 0) return tr('Zona unit penuh.', 'Your unit zones are full.');
    return '';
  }
  function doSummon(pi, uid, set, tribs) {
    var P = S.p[pi];
    (tribs || []).forEach(function (tu) {
      var f = findUid(pi, tu);
      if (f && f.z === 'm') { P.mz[f.i] = null; toGy(pi, f.c); }
    });
    var h = findUid(pi, uid);
    P.hand.splice(h.i, 1);
    var z = P.mz.indexOf(null);
    P.mz[z] = { uid: uid, id: h.c.id, pos: set ? 'def' : 'atk', face: !set, t: S.turn, att: false, chg: false, boost: 0 };
    P.ns = (P.ns || 0) + 1;
    S.fx.push({ k: 'in', uid: uid });
    var tn = tribs && tribs.length ? tr(' (tumbal ' + tribs.length + ')', ' (' + tribs.length + ' tribute' + (tribs.length > 1 ? 's' : '') + ')') : '';
    if (P.ns > 1) tn += tr(' — summon ke-' + P.ns + ' berkat ' + L(EVENTS.rush.n), ' — summon #' + P.ns + ' thanks to ' + L(EVENTS.rush.n));
    if (set) log(tr(who(pi) + ' men-set 1 unit tertutup di posisi bertahan' + tn + '.', who(pi) + ' set' + (pi ? 's' : '') + ' 1 face-down unit in defense position' + tn + '.'), pi);
    else { log(tr(who(pi) + ' Normal Summon ' + name(h.c.id) + tn + '.', who(pi) + ' Normal Summon' + (pi ? 's ' : ' ') + name(h.c.id) + tn + '.'), pi); onSummon(pi, P.mz[z]); }
  }
  // "When summoned" effects, also used by Flip Summon.
  function onSummon(pi, m) {
    var d = C[m.id], O = S.p[1 - pi], P = S.p[pi], i, k;
    if (d.tr !== 'summon') return;
    var said = function (id, en) { S.fx.push({ k: 'eff', uid: m.uid }); log('✦ ' + name(m.id) + ': ' + tr(id, en), pi); };
    if (m.id === 'cron') { if (P.deck.length) { draw(pi, 1); said('ambil 1 kartu.', 'draw 1 card.'); } }
    else if (m.id === 'canary') { P.lp += 500; S.fx.push({ k: 'dmg', p: pi, n: 500 }); said('+500 LP.', '+500 LP.'); }
    else if (m.id === 'ping') {
      for (i = 0; i < ZONES; i++) if (O.mz[i] && !O.mz[i].face) { O.mz[i].face = true; S.fx.push({ k: 'hit', uid: O.mz[i].uid }); said('unit tertutup lawan terbuka, ternyata ' + name(O.mz[i].id) + '.', 'the face-down unit is revealed as ' + name(O.mz[i].id) + '.'); return; }
    } else if (m.id === 'cache') {
      for (k = P.gy.length - 1; k >= 0; k--) if (C[P.gy[k].id].k === 'skrip') { var g = P.gy.splice(k, 1)[0]; P.hand.push(inst(g.id)); said(name(g.id) + ' kembali ke tangan.', name(g.id) + ' returns to the hand.'); return; }
    } else if (m.id === 'shell') {
      var ids = []; O.sz.forEach(function (c, j) { if (c) ids.push(j); });
      if (ids.length) { var j = ids[Math.floor(rnd() * ids.length)], c = O.sz[j]; O.sz[j] = null; toGy(1 - pi, c); said(name(c.id) + ' milik lawan hancur.', 'the opponent\'s ' + name(c.id) + ' is destroyed.'); }
    } else if (m.id === 'titan') {
      var n = 0; O.mz.forEach(function (x) { if (x && x.face && x.pos === 'atk') { x.pos = 'def'; n++; } });
      if (n) said(n + ' unit lawan dipaksa bertahan.', n + ' opposing unit' + (n > 1 ? 's are' : ' is') + ' forced into defense.');
    }
  }
  function posReason(pi, i) {
    var m = S.p[pi].mz[i];
    if (!myMain(pi)) return tr('Ubah posisi cuma di Main Phase giliranmu.', 'Change positions only in your own Main Phase.');
    if (m.t === S.turn) return tr('Unit yang baru dipanggil giliran ini belum boleh ubah posisi.', 'A unit summoned this turn can\'t change position yet.');
    if (m.chg) return tr('Unit ini sudah ubah posisi giliran ini.', 'This unit already changed position this turn.');
    if (m.att) return tr('Unit yang sudah menyerang ga bisa ubah posisi.', 'A unit that attacked can\'t change position.');
    return '';
  }
  function doPos(pi, i) {
    var m = S.p[pi].mz[i];
    if (!m.face) { m.face = true; m.pos = 'atk'; log(tr(who(pi) + ' membuka (Flip Summon) ' + name(m.id) + ' ke posisi serang.', who(pi) + ' flip' + (pi ? 's ' : ' ') + name(m.id) + ' face-up into attack position (Flip Summon).'), pi); onSummon(pi, m); }
    else { m.pos = m.pos === 'atk' ? 'def' : 'atk'; log(tr(name(m.id) + ' ' + who(pi) + ' pindah ke posisi ' + (m.pos === 'atk' ? 'serang' : 'bertahan') + '.', name(m.id) + ' (' + who(pi) + ') switches to ' + (m.pos === 'atk' ? 'attack' : 'defense') + ' position.'), pi); }
    m.chg = true;
  }
  function atkReason(pi, i) {
    var m = S.p[pi].mz[i];
    if (S.over || S.cur !== pi || S.phase !== 'battle') return tr('Menyerang cuma bisa di Battle Phase giliranmu.', 'You can only attack in your own Battle Phase.');
    if (S.turn === 1) return tr('Pemain yang jalan duluan ga boleh menyerang di giliran pertama.', 'The player who goes first can\'t attack on the first turn.');
    if (!m.face || m.pos !== 'atk') return tr('Cuma unit posisi serang yang bisa menyerang.', 'Only units in attack position can attack.');
    if ((m.an || 0) >= maxAttacks(m)) return maxAttacks(m) > 1 ? tr('Unit ini sudah menyerang 2 kali giliran ini.', 'This unit already attacked twice this turn.') : tr('Unit ini sudah menyerang giliran ini.', 'This unit already attacked this turn.');
    return '';
  }

  function spellReason(pi, c) {
    var d = C[c.id], P = S.p[pi], O = S.p[1 - pi];
    if (d.k === 'jebakan') return tr('Jebakan harus di-set dulu, lalu aktif sendiri saat lawan menyerang.', 'Traps must be set first; they go off when your opponent attacks.');
    if (!myMain(pi)) return tr('Skrip cuma bisa diaktifkan di Main Phase giliranmu.', 'Scripts can only be activated in your own Main Phase.');
    if (ev('freeze')) return tr('Change freeze: skrip ga boleh diaktifkan giliran ini.', 'Change freeze: no scripts may be activated this turn.');
    switch (d.fx) {
      case 'pull': return P.deck.length < 2 ? tr('Deck kurang dari 2 kartu.', 'Fewer than 2 cards left in your deck.') : '';
      case 'rollback': return count(O.mz) ? '' : tr('Lawan ga punya unit.', 'Your opponent has no units.');
      case 'overclock': return P.mz.some(function (m) { return m && m.face; }) ? '' : tr('Kamu butuh unit terbuka di field.', 'You need a face-up unit on the field.');
      case 'clearcache': return count(O.sz) ? '' : tr('Lawan ga punya kartu tertutup di zona skrip/jebakan.', 'Your opponent has no face-down script/trap cards.');
      case 'snapshot': return P.deck.length ? '' : tr('Deck kamu sudah habis.', 'Your deck is empty.');
      case 'autoscale': return P.mz.some(function (m) { return m && m.face; }) ? '' : tr('Kamu butuh unit terbuka di field.', 'You need a face-up unit on the field.');
      case 'kill9': return O.mz.some(function (m) { return m && m.face && atkOf(m) <= 1800; }) ? '' : tr('Lawan ga punya unit terbuka dengan ATK 1800 atau kurang.', 'Your opponent has no face-up unit with 1800 ATK or less.');
      case 'restore':
        if (P.mz.indexOf(null) < 0) return tr('Zona unit penuh.', 'Your unit zones are full.');
        return P.gy.some(function (g) { return C[g.id].k === 'unit'; }) ? '' : tr('Belum ada unit di Graveyard kamu.', 'No units in your Graveyard yet.');
    }
    return '';
  }
  function needsTarget(fx) { return fx === 'rollback' || fx === 'overclock' || fx === 'clearcache' || fx === 'restore' || fx === 'kill9'; }
  function validTarget(pi, fx, tp, z, i) {
    var P = S.p[tp], c;
    if (fx === 'rollback') return tp !== pi && z === 'm' && !!P.mz[i];
    if (fx === 'kill9') return tp !== pi && z === 'm' && !!P.mz[i] && P.mz[i].face && atkOf(P.mz[i]) <= 1800;
    if (fx === 'overclock') return tp === pi && z === 'm' && !!P.mz[i] && P.mz[i].face;
    if (fx === 'clearcache') return tp !== pi && z === 's' && !!P.sz[i];
    if (fx === 'restore') { c = S.p[pi].gy[i]; return tp === pi && z === 'g' && !!c && C[c.id].k === 'unit'; }
    return false;
  }
  // target: {p, z, i}
  // Script and trap activations remember what their effect did (the log
  // lines it wrote), so the other player gets a reveal popup with the card
  // and its outcome instead of a banner that is easy to miss.
  function withResult(id, fn) {
    var n0 = S.logN || 0;
    fn();
    var cf = null;
    for (var i = S.fx.length - 1; i >= 0; i--) if (S.fx[i].k === 'cast' && S.fx[i].id === id) { cf = S.fx[i]; break; }
    if (cf) cf.res = S.log.slice(0, (S.logN || 0) - n0).reverse().slice(1).map(function (l) { return l.t; });
  }
  function useSpell(pi, uid, tg) {
    var f0 = findUid(pi, uid);
    if (!f0) return;
    withResult(f0.c.id, function () { useSpellCore(pi, uid, tg); });
  }
  function useSpellCore(pi, uid, tg) {
    var P = S.p[pi], O = S.p[1 - pi];
    var f = findUid(pi, uid);
    if (!f) return;
    if (f.z === 'h') P.hand.splice(f.i, 1); else P.sz[f.i] = null;
    toGy(pi, f.c);
    var d = C[f.c.id];
    log(tr(who(pi) + ' mengaktifkan skrip ' + name(f.c.id) + '.', who(pi) + ' activate' + (pi ? 's' : '') + ' the script ' + name(f.c.id) + '.'), pi);
    S.fx.push({ k: 'cast', p: pi, id: f.c.id });
    if (d.fx === 'pull') draw(pi, 2);
    else if (d.fx === 'hotfix') { P.lp += 1000; S.fx.push({ k: 'dmg', p: pi, n: 1000 }); log(tr('LP ' + who(pi) + ' +1000.', who(pi) + ' gain' + (pi ? 's' : '') + ' 1000 LP.'), pi); }
    else if (d.fx === 'rollback' || d.fx === 'kill9') destroyM(1 - pi, tg.i);
    else if (d.fx === 'snapshot') { P.lp += 500; S.fx.push({ k: 'dmg', p: pi, n: 500 }); draw(pi, 1); log(tr(who(pi) + ' dapat 500 LP dan ambil 1 kartu.', who(pi) + ' gain' + (pi ? 's' : '') + ' 500 LP and draw' + (pi ? 's' : '') + ' 1 card.'), pi); }
    else if (d.fx === 'autoscale') { P.mz.forEach(function (x) { if (x && x.face) { x.boost = (x.boost || 0) + 500; S.fx.push({ k: 'hit', uid: x.uid }); } }); log(tr('Semua unit terbuka ' + (pi ? 'milik ' + oppLow() : 'milikmu') + ' ATK +500 sampai akhir giliran.', 'All of ' + (pi ? oppPoss() : 'your') + ' face-up units gain 500 ATK until the end of the turn.'), pi); }
    else if (d.fx === 'overclock') { var m = P.mz[tg.i]; m.boost = (m.boost || 0) + 1000; S.fx.push({ k: 'hit', uid: m.uid }); log(tr('ATK ' + name(m.id) + ' jadi ' + atkOf(m) + ' sampai akhir giliran.', name(m.id) + '\'s ATK is now ' + atkOf(m) + ' until the end of the turn.'), pi); }
    else if (d.fx === 'clearcache') { var s = O.sz[tg.i]; O.sz[tg.i] = null; toGy(1 - pi, s); log(tr('Kartu tertutup lawan (' + name(s.id) + ') hancur.', 'The face-down card (' + name(s.id) + ') is destroyed.'), pi); }
    else if (d.fx === 'restore') {
      var g = P.gy.splice(tg.i, 1)[0];
      var z = P.mz.indexOf(null);
      P.mz[z] = { uid: g.uid, id: g.id, pos: 'atk', face: true, t: S.turn, att: false, chg: false, boost: 0 };
      S.fx.push({ k: 'in', uid: g.uid });
      log(tr(name(g.id) + ' kembali dari Graveyard (Special Summon).', name(g.id) + ' comes back from the Graveyard (Special Summon).'), pi);
    }
  }
  function setReason(pi) {
    if (!myMain(pi)) return tr('Set cuma bisa di Main Phase giliranmu.', 'You can only set cards in your own Main Phase.');
    if (S.p[pi].sz.indexOf(null) < 0) return tr('Zona skrip/jebakan penuh.', 'Your script/trap zones are full.');
    return '';
  }
  function doSetST(pi, uid) {
    var P = S.p[pi], f = findUid(pi, uid);
    P.hand.splice(f.i, 1);
    P.sz[P.sz.indexOf(null)] = { uid: uid, id: f.c.id, t: S.turn };
    log(tr(who(pi) + ' men-set 1 kartu tertutup di zona skrip/jebakan.', who(pi) + ' set' + (pi ? 's' : '') + ' 1 face-down card in the script/trap zone.'), pi);
  }

  // ---------- battle ----------
  function trapList(pi) {
    var out = [];
    S.p[pi].sz.forEach(function (c, i) { if (c && C[c.id].k === 'jebakan' && c.t < S.turn) out.push(i); });
    return out;
  }
  function applyTrap(d, si, ap, ai) {
    var t0 = S.p[d].sz[si];
    withResult(t0.id, function () { applyTrapCore(d, si, ap, ai); });
  }
  function applyTrapCore(d, si, ap, ai) {
    var P = S.p[d], t = P.sz[si];
    P.sz[si] = null;
    toGy(d, t);
    S.fx.push({ k: 'cast', p: d, id: t.id });
    log(tr(who(d) + ' membuka jebakan ' + name(t.id) + '!', who(d) + ' spring' + (d ? 's' : '') + ' the trap ' + name(t.id) + '!'), d);
    var fx = C[t.id].fx;
    if (fx === 'firewall') { S.battleOver = true; log(tr('Serangan dibatalkan dan Battle Phase berakhir.', 'The attack is cancelled and the Battle Phase ends.'), d); }
    else if (fx === 'honeypot') destroyM(ap, ai);
    else if (fx === 'ratelimit') { var ra = S.p[ap].mz[ai]; if (ra) { ra.pos = 'def'; log(tr(name(ra.id) + ' kena rate limit: serangan batal, pindah ke posisi bertahan.', name(ra.id) + ' gets rate limited: the attack is cancelled and it switches to defense.'), d); } }
    else if (fx === 'breaker') {
      S.p[ap].mz.forEach(function (m) { if (m && m.face && m.pos === 'atk') m.pos = 'def'; });
      log(tr('Semua unit posisi serang ' + who(ap) + ' pindah ke posisi bertahan.', 'All of ' + (ap ? oppPoss() : 'your') + ' attack-position units switch to defense.'), d);
    }
  }
  function askTrap(d, ai, ti) {
    var list = trapList(d);
    if (!list.length) return Promise.resolve(-1);
    if (d === 1) return online() ? take('trap').then(function (m) { return m.si; }) : Promise.resolve(aiTrapPick(list, ai, ti, 1));
    if (S.sim) return Promise.resolve(aiTrapPick(list, ai, ti, 0));
    return new Promise(function (res) { S.pend = { k: 'trap', list: list, ai: ai, ti: ti, res: res }; render(); });
  }
  async function attack(pi, ai, ti) {
    var P = S.p[pi], d = 1 - pi, D = S.p[d];
    var A = P.mz[ai], uid = A.uid;
    A.att = true;
    A.an = (A.an || 0) + 1;
    var T = ti >= 0 ? D.mz[ti] : null;
    log(ti < 0 ? tr(name(A.id) + ' (' + who(pi) + ') menyerang langsung!', name(A.id) + ' (' + who(pi) + ') attacks directly!') :
      tr(name(A.id) + ' (' + who(pi) + ') menyerang ' + (T.face ? name(T.id) : tr('unit tertutup', 'a face-down unit')) + '.', name(A.id) + ' (' + who(pi) + ') attacks ' + (T.face ? name(T.id) : 'a face-down unit') + '.'), pi);
    S.fx.push({ k: 'atk', uid: uid });
    if (T) S.fx.push({ k: 'hit', uid: T.uid });
    render();
    await pause(550);
    var si = await askTrap(d, ai, ti);
    if (S.over) return;
    if (si >= 0) { applyTrap(d, si, pi, ai); render(); await pause(600); return; }
    A = P.mz[ai];
    if (!A || A.uid !== uid || A.pos !== 'atk') return;
    var atk = atkOf(A);
    var bd = function (who2, n) { damage(who2, ev('incident') ? n * 2 : n); };
    var won = function () { var a = P.mz[ai]; if (a && a.uid === uid && a.id === 'patch') { P.lp += 500; S.fx.push({ k: 'dmg', p: pi, n: 500 }); log('✦ ' + name('patch') + ': ' + tr('+500 LP.', '+500 LP.'), pi); } };
    if (ti < 0) { bd(d, atk); render(); await pause(500); return; }
    T = D.mz[ti];
    if (!T) return;
    if (!T.face) { T.face = true; log(tr('Unit tertutup itu terbuka: ' + name(T.id) + ' (DEF ' + C[T.id].def + ').', 'The face-down unit is flipped: ' + name(T.id) + ' (DEF ' + C[T.id].def + ').'), d); render(); await pause(500); }
    if (T.pos === 'atk') {
      var ta = atkOf(T);
      if (atk > ta) { destroyM(d, ti); bd(d, atk - ta); won(); }
      else if (atk < ta) { destroyM(pi, ai); bd(pi, ta - atk); }
      else { destroyM(d, ti); destroyM(pi, ai); log(tr('ATK sama, dua-duanya hancur.', 'Equal ATK: both are destroyed.')); }
    } else {
      var df = C[T.id].def;
      if (atk > df) { destroyM(d, ti); if (A.id === 'hawk') { log('✦ ' + name('hawk') + ': ' + tr('serangan tembus.', 'the attack pierces through.'), pi); bd(d, atk - df); } won(); }
      else if (atk < df) { bd(pi, df - atk); log(tr('DEF lebih tinggi dari ATK, penyerang yang kena damage.', 'DEF was higher than ATK, so the attacker takes the damage.')); }
      else log(tr('ATK sama dengan DEF, tidak terjadi apa-apa.', 'ATK equals DEF, nothing happens.'));
    }
    render();
    await pause(500);
  }

  // ---------- turn flow ----------
  function startTurn(pi) {
    S.turn++;
    S.cur = pi;
    S.battleOver = false;
    var P = S.p[pi];
    P.ns = 0;
    P.mz.forEach(function (m) { if (m) { m.att = false; m.an = 0; m.chg = false; } });
    S.phase = 'draw';
    log(tr('— Giliran ' + S.turn + ': ' + who(pi) + ' —', '— Turn ' + S.turn + ': ' + (pi ? oppLow() : 'you') + ' —'), pi);
    if (S.mode !== 'lesson' && S.turn > 1) {
      S.ev = rollEvent();
      if (S.ev !== 'calm') log('⚡ ' + tr('Kejadian server: ', 'Server event: ') + L(EVENTS[S.ev].n) + '. ' + L(EVENTS[S.ev].d), -1);
    } else if (S.mode !== 'lesson') S.ev = null;
    S.fx.push({ k: 'banner', p: pi });
    if (S.turn > 1) {
      if (!draw(pi, ev('deploy') ? 2 : 1)) return;
      log(tr(who(pi) + ' draw ' + (ev('deploy') ? 2 : 1) + ' kartu.', who(pi) + ' draw' + (pi ? 's ' : ' ') + (ev('deploy') ? 2 : 1) + ' card' + (ev('deploy') ? 's' : '') + '.'), pi);
    }
    if (ev('patchday')) { P.lp += 500; S.fx.push({ k: 'dmg', p: pi, n: 500 }); }
    S.phase = 'main1';
  }
  function setPhase(ph) {
    S.phase = ph;
    S.sel = null; S.pend = null;
    log(tr('Masuk ' + ph.replace('main', 'Main ').replace('battle', 'Battle Phase') + '.', 'Entering ' + ph.replace('main', 'Main ').replace('battle', 'Battle Phase') + '.'), S.cur);
  }
  async function endTurn() {
    var pi = S.cur, P = S.p[pi];
    S.phase = 'end';
    S.sel = null; S.pend = null;
    while (P.hand.length > HAND_MAX && !S.over) {
      if (pi === 0 && S.sim) {
        var sc = P.hand.splice(aiDiscardPick(0), 1)[0];
        toGy(0, sc);
      } else if (pi === 0) {
        await new Promise(function (res) { S.pend = { k: 'discard', res: res }; render(); });
      } else if (online()) {
        var dm = await take('discard');
        var dc = P.hand.splice(dm.i, 1)[0];
        toGy(1, dc);
        log(tr('Lawan membuang ' + name(dc.id) + ' (batas tangan ' + HAND_MAX + ').', 'Your opponent discards ' + name(dc.id) + ' (hand limit ' + HAND_MAX + ').'), 1);
      } else {
        var idx = aiDiscardPick(1);
        var c = P.hand.splice(idx, 1)[0];
        toGy(1, c);
        log(tr('AI membuang 1 kartu (batas tangan ' + HAND_MAX + ').', 'AI discards 1 card (hand limit ' + HAND_MAX + ').'), 1);
      }
    }
    S.p.forEach(function (Q) { Q.mz.forEach(function (m) { if (m) m.boost = 0; }); });
    if (S.over) { render(); return; }
    startTurn(1 - pi);
    render();
    if (!S.over && S.mode === 'duel' && (S.cur === 1 || S.sim)) await aiTurn(S.cur);
  }

  // ---------- AI ----------
  // Each duel the AI picks a play style, so it doesn't play the same way
  // every time. All AI moves go through the same rule checks as the
  // player's (summonReason, spellReason, posReason, atkReason) and it never
  // looks at face-down cards. Written for any seat (me = 0 or 1) so the
  // automated balance check can let two AIs play each other.
  var STYLES = {
    agresif: { n: ['Agresif', 'Aggressive'], d: ['suka menyerang duluan dan memakai jebakan dengan cepat', 'loves to strike first and springs traps quickly'], aggr: 0.9, careful: 0.2, noise: 250 },
    bertahan: { n: ['Bertahan', 'Defensive'], d: ['main aman, rajin set unit, dan menyimpan jebakan untuk serangan besar', 'plays it safe, sets units, and saves traps for big attacks'], aggr: 0.35, careful: 0.85, noise: 200 },
    licik: { n: ['Licik', 'Tricky'], d: ['memancing jebakanmu dengan unit kecil dan membersihkan kartu tertutupmu dulu', 'baits your traps with small units and clears your face-down cards first'], aggr: 0.6, careful: 0.6, noise: 350 }
  };
  function pickStyle() { var k = Object.keys(STYLES); return k[Math.floor(Math.random() * k.length)]; }
  function sty(me) { return STYLES[(S.ai && S.ai[me]) || 'agresif']; }
  function jitter(me) { return (Math.random() - 0.5) * 2 * sty(me).noise; }
  function threatAtk(pi) {
    var best = 0;
    S.p[pi].mz.forEach(function (m) { if (m && m.face && m.pos === 'atk') best = Math.max(best, atkOf(m)); });
    return best;
  }
  function anyThreat(pi) {
    var best = 0;
    S.p[pi].mz.forEach(function (m) { if (m && m.face) best = Math.max(best, atkOf(m)); });
    return best;
  }
  // rough worth of a card in hand, used for discards
  function cardWorth(id) {
    var d = C[id];
    if (d.k === 'unit') return d.atk + (d.e ? 300 : 0) - (tribNeed(d.lv) ? 400 : 0);
    return { rollback: 2600, honeypot: 2400, restore: 2000, firewall: 2000, kill9: 1900, pull: 1800, overclock: 1700, ratelimit: 1700, breaker: 1600, clearcache: 1500, autoscale: 1400, snapshot: 1300, hotfix: 1100 }[id] || 1200;
  }
  function aiDiscardPick(me) {
    var P = S.p[me == null ? 1 : me], best = 0, bv = Infinity;
    P.hand.forEach(function (c, i) { var v = cardWorth(c.id); if (v < bv) { bv = v; best = i; } });
    return best;
  }
  // Best target for an attacker with this ATK: -1 = direct attack, null = don't attack.
  function aiPickTarget(atk, me) {
    me = me == null ? 1 : me;
    var O = S.p[1 - me], any = false, best = null, bv = -Infinity, st = sty(me);
    O.mz.forEach(function (m, i) {
      if (!m) return;
      any = true;
      var v;
      if (!m.face) { if (atk >= 1900 - st.aggr * 500) v = 500 - st.careful * 200; }
      else if (m.pos === 'atk') { var a = atkOf(m); if (atk > a) v = a + 300 + (atk - a) * 0.3; else if (atk === a && st.aggr > 0.8 && a >= 1800) v = 200; }
      else if (atk > C[m.id].def) v = 300 + C[m.id].atk * 0.4;
      if (v !== undefined && v > bv) { bv = v; best = i; }
    });
    return any ? best : -1;
  }
  function aiHand(id, me) { var h = S.p[me == null ? 1 : me].hand; for (var i = 0; i < h.length; i++) if (h[i].id === id) return h[i]; return null; }
  async function aiStep(fn) { fn(); render(); await pause(750); }
  // Damage this side could deal directly right now (opponent has no units).
  function directPotential(me, extra) {
    var sum = 0;
    S.p[me].mz.forEach(function (m) { if (m && m.face && m.pos === 'atk') sum += (atkOf(m) + (extra || 0)) * (C[m.id].tr === 'double' ? 2 : 1); });
    return ev('incident') ? sum * 2 : sum;
  }
  function summonValue(me, id) {
    var d = C[id], O = S.p[1 - me], P = S.p[me], v = d.atk;
    if (id === 'cron') v += 500;
    if (id === 'canary') v += 300;
    if (id === 'ping' && O.mz.some(function (m) { return m && !m.face; })) v += 400;
    if (id === 'cache' && P.gy.some(function (g) { return C[g.id].k === 'skrip'; })) v += 600;
    if (id === 'shell' && count(O.sz)) v += 700;
    if (id === 'titan' && O.mz.some(function (m) { return m && m.face && m.pos === 'atk'; })) v += 700;
    if (id === 'kernel') v += 600;
    return v + jitter(me);
  }

  async function aiMain(me) {
    me = me == null ? 1 : me;
    var op = 1 - me, P = S.p[me], O = S.p[op], st = sty(me), c, k;
    var use = function (cc, tg) { return aiStep(function () { useSpell(me, cc.uid, tg); }); };
    // card advantage first
    if ((c = aiHand('pull', me)) && !spellReason(me, c) && P.deck.length > 6) await use(c);
    if ((c = aiHand('snapshot', me)) && !spellReason(me, c) && P.deck.length > 5) await use(c);
    if ((c = aiHand('hotfix', me)) && !spellReason(me, c) && P.lp <= 7500 - st.aggr * 1500) await use(c);
    // removal: hit the biggest threat, or anything blocking lethal
    var myBest = anyThreat(me);
    if ((c = aiHand('kill9', me)) && !spellReason(me, c)) {
      var ki = -1, ka = -1;
      O.mz.forEach(function (m, i) { if (m && m.face && atkOf(m) <= 1800 && atkOf(m) > ka) { ka = atkOf(m); ki = i; } });
      if (ki >= 0 && (ka >= 1000 || st.aggr > 0.8)) await use(c, { p: op, z: 'm', i: ki });
    }
    if ((c = aiHand('rollback', me)) && !spellReason(me, c)) {
      var ti = -1, tv = -1;
      O.mz.forEach(function (m, i) { if (!m) return; var v = m.face ? Math.max(atkOf(m), C[m.id].def) + (C[m.id].e ? 300 : 0) : 1400; if (v > tv) { tv = v; ti = i; } });
      var lethalAfter = count(O.mz) === 1 && directPotential(me) >= O.lp;
      if (ti >= 0 && (lethalAfter || tv > myBest || tv >= 2400 - st.aggr * 600)) await use(c, { p: op, z: 'm', i: ti });
    }
    if ((c = aiHand('restore', me)) && !spellReason(me, c)) {
      var gi = -1, ga = 0;
      P.gy.forEach(function (g, i) { if (C[g.id].k === 'unit' && C[g.id].atk > ga) { ga = C[g.id].atk; gi = i; } });
      if (ga >= 1500) await use(c, { p: me, z: 'g', i: gi });
    }
    // summon (twice in rush hour)
    for (var round = 0; round < 2 && (P.ns || 0) < nsMax(); round++) {
      var mine = [];
      P.mz.forEach(function (m, i) { if (m) mine.push({ i: i, m: m, v: (m.face ? atkOf(m) : 1000) + (C[m.id].e ? 200 : 0) }); });
      mine.sort(function (a, b) { return a.v - b.v; });
      var best = null;
      P.hand.forEach(function (h) {
        var d = C[h.id];
        if (d.k !== 'unit' || summonReason(me, h)) return;
        var need = tribNeed(d.lv);
        var fod = mine.slice(0, need), cost = 0;
        fod.forEach(function (f) { cost += f.v; });
        if (need && cost >= d.atk * 0.8) return;
        var val = summonValue(me, h.id) - cost * 0.7;
        if (!best || val > best.val) best = { h: h, val: val, fod: fod };
      });
      if (!best) break;
      var bd = C[best.h.id], threat = threatAtk(op);
      // set face-down when it would just get run over, more often when careful
      var weak = bd.atk + st.aggr * 400 < threat;
      var set = !best.fod.length && !C[best.h.id].tr && weak && (bd.def >= threat - 200 || st.careful > 0.5 || bd.def > bd.atk);
      if (C[best.h.id].tr === 'summon' && weak && st.careful > 0.7 && bd.def > bd.atk) set = true;
      await aiStep(function () { doSummon(me, best.h.uid, set, best.fod.map(function (f) { return f.m.uid; })); });
    }
    // clear face-down cards before attacking (tricky style always does)
    if ((c = aiHand('clearcache', me)) && !spellReason(me, c) && (count(P.mz) || st === STYLES.licik)) {
      var si = O.sz.findIndex(function (s) { return !!s; });
      await use(c, { p: op, z: 's', i: si });
    }
    // traps go face-down; careful styles keep one card back for later turns
    var traps = P.hand.filter(function (h) { return C[h.id].k === 'jebakan'; });
    traps.forEach(function () {});
    for (k = 0; k < traps.length; k++) {
      if (setReason(me)) break;
      if (k > 0 && st.careful > 0.8 && count(P.sz) >= 2) break;
      var tc = traps[k];
      await aiStep(function () { doSetST(me, tc.uid); });
    }
    // positions: hide weak units in defense, flip or switch strong ones back
    var thr = threatAtk(op);
    for (k = 0; k < ZONES; k++) {
      var m = P.mz[k];
      if (!m || posReason(me, k)) continue;
      var a = atkOf(m), df = C[m.id].def, kk = k;
      if (m.face && m.pos === 'atk' && a < thr - st.aggr * 300 && df > a) await aiStep(function () { doPos(me, kk); });
      else if (m.pos === 'def' && (a > thr || (!count(O.mz) && a >= 1000)) && (a >= 1200 || st.aggr > 0.8) && (!m.face || a > df || st.aggr > 0.5)) await aiStep(function () { doPos(me, kk); });
    }
    if (S.turn <= 1) return;
    // boosts: use them for lethal, or when they turn a lost fight into a win
    var lethalNow = !count(O.mz) && directPotential(me) >= O.lp;
    if (!lethalNow && (c = aiHand('autoscale', me)) && !spellReason(me, c)) {
      var ready = P.mz.filter(function (x) { return x && x.face && x.pos === 'atk' && !x.att; });
      var gains = ready.filter(function (x) { return aiPickTarget(atkOf(x), me) === null && aiPickTarget(atkOf(x) + 500, me) !== null; }).length;
      if ((!count(O.mz) && directPotential(me, 500) >= O.lp) || gains >= 1 && ready.length >= 2 || ready.length >= 3) await use(c);
    }
    lethalNow = !count(O.mz) && directPotential(me) >= O.lp;
    if (!lethalNow && (c = aiHand('overclock', me)) && !spellReason(me, c)) {
      var pickI = -1, pv = -1;
      P.mz.forEach(function (x, i) {
        if (!x || !x.face || x.pos !== 'atk' || x.att) return;
        var now = aiPickTarget(atkOf(x), me), boosted = aiPickTarget(atkOf(x) + 1000, me);
        var v = (now === -1 ? 600 : 0) + (now === null && boosted !== null ? 1000 : 0) + (!count(O.mz) && directPotential(me, 0) + 1000 >= O.lp ? 3000 : 0);
        if (v > pv && v > 0) { pv = v; pickI = i; }
      });
      if (pickI >= 0 && (pv >= 1000 || st.aggr > 0.5)) await use(c, { p: me, z: 'm', i: pickI });
    }
  }
  async function aiBattle(me) {
    me = me == null ? 1 : me;
    var P = S.p[me], O = S.p[1 - me], st = sty(me);
    var order = [];
    P.mz.forEach(function (m, i) { if (m) order.push(i); });
    // with face-down cards waiting, tricky/careful AIs lead with their weakest unit as bait
    var bait = count(O.sz) > 0 && st.careful >= 0.6 && !( !count(O.mz) && directPotential(me) >= O.lp);
    order.sort(function (a, b) { return bait ? atkOf(P.mz[a]) - atkOf(P.mz[b]) : atkOf(P.mz[b]) - atkOf(P.mz[a]); });
    for (var k = 0; k < order.length; k++) {
      if (S.over || S.battleOver) break;
      var i = order[k], m = P.mz[i];
      while (m && !atkReason(me, i) && !S.over && !S.battleOver) {
        var t = aiPickTarget(atkOf(m), me);
        if (t === null) break;
        await attack(me, i, t);
        m = P.mz[i];
      }
    }
  }
  // Trap choice when the other side attacks; d is the defender.
  function aiTrapPick(list, ai, ti, d) {
    d = d == null ? 1 : d;
    var ap = 1 - d, A = S.p[ap].mz[ai], atk = atkOf(A), D = S.p[d], st = sty(d);
    var lethal = ti < 0 && (ev('incident') ? atk * 2 : atk) >= D.lp;
    var loss = 0;
    if (ti < 0) loss = atk;
    else {
      var T = D.mz[ti];
      if (T.pos === 'atk') loss = atk > atkOf(T) ? atkOf(T) + (atk - atkOf(T)) : (atk === atkOf(T) ? atkOf(T) / 2 : 0);
      else if (atk > C[T.id].def) loss = C[T.id].atk * 0.6 + (A.id === 'hawk' ? atk - C[T.id].def : 0);
    }
    var attackers = S.p[ap].mz.filter(function (m) { return m && m.face && m.pos === 'atk' && (m.an || 0) < maxAttacks(m); }).length;
    var bar = lethal ? 0 : (900 + st.careful * 900 - st.aggr * 400);
    if (loss < bar) return -1;
    var best = -1, bv = -1;
    list.forEach(function (si) {
      var id = D.sz[si].id, v = 0;
      if (id === 'honeypot') v = atk + (C[A.id].e ? 300 : 0);
      else if (id === 'firewall') v = loss + (attackers - 1) * 700;
      else if (id === 'breaker') v = attackers >= 2 ? loss + attackers * 500 : loss * 0.6;
      else if (id === 'ratelimit') v = loss * 0.9 + 200;
      // careful AIs keep the strongest trap for a bigger attacker
      if (id === 'honeypot' && !lethal && atk < 1700 && st.careful > 0.7) v *= 0.4;
      v += jitter(d) * 0.5;
      if (v > bv) { bv = v; best = si; }
    });
    return best;
  }
  async function aiTurn(me) {
    me = me == null ? 1 : me;
    S.busy = true;
    render();
    await pause(700);
    if (!S.over) await aiMain(me);
    if (!S.over && S.turn > 1) {
      setPhase('battle'); render(); await pause(500);
      await aiBattle(me);
    }
    if (!S.over) { setPhase('main2'); render(); await pause(400); }
    S.busy = false;
    if (!S.over) await endTurn();
    render();
  }

  // ---------- lessons ----------
  function sel() { var f = S.sel != null ? findUid(0, S.sel) : null; return f ? f.c.id : null; }
  function is(a, type, id) { return a.a === type && (id == null || a.id === id); }
  async function oppSummon(id, set, tribs) {
    var P = S.p[1], c = aiHand(id);
    if (!c) { c = inst(id); P.hand.push(c); }
    doSummon(1, c.uid, set, tribs);
    render(); await pause(900);
  }
  async function oppAttack(id, tid) {
    var ai = onField(1, id), ti = tid ? onField(0, tid) : -1;
    if (S.phase !== 'battle') { setPhase('battle'); render(); await pause(600); }
    await attack(1, ai, ti);
  }
  async function oppEnd() { await pause(500); S.busy = false; await endTurn(); }

  function setupBoard(cfg) {
    newState('lesson');
    S.turn = cfg.turn; S.cur = 0; S.phase = 'main1';
    [cfg.me, cfg.ai].forEach(function (pc, pi) {
      var P = S.p[pi];
      P.lp = pc.lp || START_LP;
      P.hand = (pc.hand || []).map(inst);
      P.deck = (pc.deck || ['cache', 'hawk', 'pull', 'ping', 'golem', 'cron', 'hotfix', 'portguard', 'patch', 'zombie']).map(inst);
      (pc.mz || []).forEach(function (m, i) {
        P.mz[i] = { uid: ++uidN, id: m[0], pos: m[1] || 'atk', face: m[2] !== false, t: 0, att: false, chg: false, boost: 0 };
      });
      P.gy = (pc.gy || []).map(inst);
    });
    log(tr('— Pelajaran dimulai —', '— Lesson starts —'));
  }

  var LESSONS = [
    {
      t: ['Papan, LP, dan giliran', 'The board, LP, and turns'],
      sum: ['Kenalan dengan area permainan, urutan fase, dan cara memanggil unit pertamamu.', 'Get to know the play area, the phase order, and how to summon your first unit.'],
      setup: function () {
        setupBoard({ turn: 1, me: { hand: ['golem', 'ping', 'portguard', 'pull', 'firewall'] }, ai: { hand: ['ping', 'cache', 'hotfix', 'zombie', 'cron'] } });
      },
      steps: [
        { say: ['Selamat datang di duel! Dua pemain saling serang. Masing-masing mulai dengan <b>8000 LP</b> (Life Points). Siapa yang LP-nya habis duluan, dia kalah.', 'Welcome to the duel! Two players fight each other. Each starts with <b>8000 LP</b> (Life Points). Whoever hits 0 LP first loses.'], hl: '.dl-lp', next: 1 },
        { say: ['Tiap pemain punya <b>deck</b> (tumpukan kartu tertutup), <b>tangan</b> (kartu yang bisa kamu pakai, ada di bawah), dan <b>Graveyard</b> atau kuburan (kartu yang sudah hancur atau sudah dipakai). Di awal duel kamu ambil 5 kartu.', 'Each player has a <b>deck</b> (face-down pile), a <b>hand</b> (the cards you can play, at the bottom), and a <b>Graveyard</b> (cards that were destroyed or used up). You start the duel with 5 cards.'], hl: '.dl-pile, .dl-hand', next: 1 },
        { say: ['Ini <b>field</b>. Baris dekat tengah adalah 5 zona <b>Unit</b> (di TCG lain disebut Monster), tempat pasukanmu bertarung. Baris luar adalah 5 zona <b>Skrip/Jebakan</b> (Spell/Trap). Field atas punya lawan, field bawah punyamu.', 'This is the <b>field</b>. The rows near the middle are 5 <b>Unit</b> zones (called Monsters in other TCGs), where your fighters stand. The outer rows are 5 <b>Script/Trap</b> zones (Spell/Trap). The top half belongs to your opponent, the bottom half to you.'], hl: '.dl-row', next: 1 },
        { say: ['Satu giliran punya 5 fase berurutan: <b>Draw</b> (ambil 1 kartu), <b>Main 1</b> (panggil unit, pakai skrip, set kartu), <b>Battle</b> (menyerang), <b>Main 2</b>, lalu <b>End</b>. Yang jalan duluan tidak draw dan tidak boleh menyerang di giliran pertama, biar adil.', 'A turn has 5 phases in order: <b>Draw</b> (take 1 card), <b>Main 1</b> (summon units, use scripts, set cards), <b>Battle</b> (attack), <b>Main 2</b>, then <b>End</b>. Whoever goes first skips the draw and can\'t attack on the very first turn, to keep it fair.'], hl: '.dl-phases', next: 1 },
        { say: ['Sekarang Main 1 giliranmu. Ketuk kartu <b>Golem Kontainer</b> di tanganmu untuk melihat detailnya.', 'It\'s your Main 1 now. Tap <b>Container Golem</b> in your hand to see its details.'], hl: '.dl-hand [data-cid="golem"]', done: function () { return sel() === 'golem'; } },
        { say: ['Angka di kartu: <b>Lv</b> (level), <b>ATK</b> (kekuatan menyerang), dan <b>DEF</b> (kekuatan bertahan). Unit level 1 sampai 4 bisa langsung dipanggil. Tiap giliran kamu dapat jatah <b>1 kali Normal Summon</b>. Ketuk <b>summon (serang)</b>.', 'The numbers on a card: <b>Lv</b> (level), <b>ATK</b> (attack strength), and <b>DEF</b> (defense strength). Units of level 1 to 4 can be summoned right away. Each turn you get <b>1 Normal Summon</b>. Tap <b>summon (attack)</b>.'], hl: '[data-act="summon"]', allow: function (a) { return is(a, 'summon', 'golem') && !a.set; }, done: function () { return onField(0, 'golem') >= 0; } },
        { say: ['Golem sekarang di field dalam <b>posisi serang</b> (berdiri tegak). Posisi serang pakai ATK. Ada juga <b>posisi bertahan</b> (kartu miring) yang pakai DEF. Kalau di-<b>Set</b>, unit masuk posisi bertahan dalam keadaan tertutup, jadi lawan ga tahu isinya.', 'The Golem is now on the field in <b>attack position</b> (upright). Attack position uses ATK. There is also <b>defense position</b> (card turned sideways), which uses DEF. If you <b>Set</b> a unit, it goes into defense position face-down, so your opponent can\'t see what it is.'], hl: '.dl-row-m.me', next: 1 },
        { say: ['Jatah Normal Summon sudah terpakai, dan ini giliran pertama jadi belum boleh menyerang. Ketuk <b>akhiri giliran</b>.', 'Your Normal Summon is used up, and it\'s the first turn so you can\'t attack yet. Tap <b>end turn</b>.'], hl: '[data-act="end"]', allow: function (a) { return is(a, 'end'); }, done: function () { return S.cur === 1; } },
        { say: ['Sekarang giliran lawan. Perhatikan apa yang dia lakukan...', 'Now it\'s your opponent\'s turn. Watch what they do...'], opp: async function () { await oppSummon('ping', true); await oppEnd(); } },
        { say: ['Lawan men-<b>Set</b> 1 unit tertutup di posisi bertahan. Kamu ga tahu isinya sampai diserang. Sekarang giliranmu lagi, dan di <b>Draw Phase</b> kamu otomatis ambil 1 kartu (lihat tanganmu).', 'Your opponent <b>Set</b> 1 face-down unit in defense position. You won\'t know what it is until it\'s attacked. It\'s your turn again, and in the <b>Draw Phase</b> you automatically took 1 card (check your hand).'], hl: '.dl-row-m.op, .dl-hand', next: 1 },
        { say: ['Pelajaran 1 selesai! Kamu sudah paham papan, LP, fase, dan Normal Summon. Berikutnya: cara bertarung di Battle Phase.', 'Lesson 1 done! You now know the board, LP, phases, and Normal Summon. Next up: how fighting works in the Battle Phase.'], next: 1, fin: 1 }
      ]
    },
    {
      t: ['Battle Phase: menghitung damage', 'Battle Phase: working out damage'],
      sum: ['Serang unit lawan dan pahami kapan unit hancur dan siapa yang kena damage.', 'Attack enemy units and learn when a unit is destroyed and who takes damage.'],
      setup: function () {
        setupBoard({ turn: 4, me: { hand: ['cache', 'hotfix'], mz: [['golem'], ['patch']] }, ai: { hand: ['cron', 'pull', 'hawk'], mz: [['ping'], ['portguard', 'def']] } });
      },
      steps: [
        { say: ['Kamu punya Golem Kontainer (ATK 1700) dan Ksatria Patch (ATK 1800). Lawan punya Bot Ping (posisi serang, ATK 1200) dan Penjaga Port (posisi bertahan, DEF 1900). Tiap unit posisi serang boleh menyerang <b>1 kali</b> per giliran.', 'You have Container Golem (ATK 1700) and Patch Knight (ATK 1800). Your opponent has Ping Bot (attack position, ATK 1200) and Port Guard (defense position, DEF 1900). Each attack-position unit may attack <b>once</b> per turn.'], hl: '.dl-row-m', next: 1 },
        { say: ['Ketuk <b>battle</b> untuk masuk Battle Phase.', 'Tap <b>battle</b> to enter the Battle Phase.'], hl: '[data-act="battle"]', allow: function (a) { return is(a, 'battle'); }, done: function () { return S.phase === 'battle'; } },
        { say: ['Aturan <b>ATK lawan ATK</b>: yang ATK-nya lebih kecil hancur, dan pemiliknya kena damage sebesar selisihnya. Kalau sama, dua-duanya hancur. Ketuk <b>Golem Kontainer</b>, pilih <b>serang</b>, lalu ketuk <b>Bot Ping</b>.', 'The <b>ATK vs ATK</b> rule: the unit with lower ATK is destroyed, and its owner takes the difference as damage. If they\'re equal, both are destroyed. Tap <b>Container Golem</b>, choose <b>attack</b>, then tap <b>Ping Bot</b>.'], hl: '.dl-row-m.me [data-cid="golem"], [data-act="aim"], .dl-row-m.op [data-cid="ping"]', allow: function (a) { return (is(a, 'aim', 'golem')) || (is(a, 'attack', 'golem') && a.to === 'ping'); }, done: function () { return inGy(1, 'ping') && !S.busy; } },
        { say: ['1700 lawan 1200: Bot Ping hancur dan lawan kena <b>500 damage</b> (1700 − 1200). LP lawan sekarang 7500.', '1700 vs 1200: Ping Bot is destroyed and your opponent takes <b>500 damage</b> (1700 − 1200). Their LP is now 7500.'], hl: '.dl-side.op .dl-lp', next: 1 },
        { say: ['Aturan <b>ATK lawan DEF</b>: kalau ATK lebih besar, unit yang bertahan hancur tapi pemiliknya <b>tidak</b> kena damage. Kalau ATK lebih kecil, unit ga hancur dan justru <b>penyerang</b> yang kena selisihnya. Coba serang Penjaga Port (DEF 1900) pakai Ksatria Patch (ATK 1800).', 'The <b>ATK vs DEF</b> rule: if ATK is higher, the defending unit is destroyed but its owner takes <b>no</b> damage. If ATK is lower, nothing is destroyed and the <b>attacker</b> takes the difference instead. Try attacking Port Guard (DEF 1900) with Patch Knight (ATK 1800).'], hl: '.dl-row-m.me [data-cid="patch"], [data-act="aim"], .dl-row-m.op [data-cid="portguard"]', allow: function (a) { return is(a, 'aim', 'patch') || (is(a, 'attack', 'patch') && a.to === 'portguard'); }, done: function () { var i = onField(0, 'patch'); return i >= 0 && S.p[0].mz[i].att && !S.busy; } },
        { say: ['Aduh, kamu kena <b>100 damage</b> (1900 − 1800) dan Penjaga Port tetap berdiri. Pelajarannya: cek DEF dulu sebelum menyerang unit bertahan. Unit dengan DEF tinggi enak dipakai buat menahan serangan.', 'Ouch, you took <b>100 damage</b> (1900 − 1800) and Port Guard is still standing. The lesson: check DEF before you attack a defending unit. High-DEF units are great at holding off attacks.'], hl: '.dl-side.me .dl-lp', next: 1 },
        { say: ['Pelajaran 2 selesai! Ringkasnya: ATK lawan ATK, yang kalah hancur dan pemiliknya kena selisih. ATK lawan DEF, pemilik unit bertahan aman dari damage. Berikutnya: memanggil unit besar dengan tumbal.', 'Lesson 2 done! In short: ATK vs ATK, the loser is destroyed and its owner takes the difference. ATK vs DEF, the defender\'s owner takes no damage. Next up: summoning big units with tributes.'], next: 1, fin: 1 }
      ]
    },
    {
      t: ['Tribute Summon dan serangan langsung', 'Tribute Summon and direct attacks'],
      sum: ['Korbankan unit kecil untuk memanggil unit level tinggi, lalu serang LP lawan langsung.', 'Sacrifice small units to summon a high-level one, then hit your opponent\'s LP directly.'],
      setup: function () {
        setupBoard({ turn: 5, me: { hand: ['kernel', 'lb', 'ping'], mz: [['cron'], ['zombie']] }, ai: { hand: ['cron', 'hawk'], mz: [] } });
      },
      steps: [
        { say: ['Unit kuat butuh <b>tumbal</b> (Tribute): level 5–6 butuh 1 unit kamu di field, level 7 ke atas butuh 2. Unit yang dikorbankan masuk Graveyard. Tribute Summon tetap memakai jatah Normal Summon.', 'Strong units need <b>tributes</b>: level 5–6 needs 1 of your units on the field, level 7 and up needs 2. Tributed units go to the Graveyard. A Tribute Summon still uses your one Normal Summon.'], hl: '.dl-hand [data-cid="kernel"], .dl-hand [data-cid="lb"]', next: 1 },
        { say: ['Naga Kernel itu level 8 (ATK 3000). Ketuk <b>Naga Kernel</b>, pilih <b>summon (serang)</b>, lalu ketuk <b>Kucing Cron</b> dan <b>Proses Zombie</b> sebagai tumbal.', 'Kernel Dragon is level 8 (ATK 3000). Tap <b>Kernel Dragon</b>, choose <b>summon (attack)</b>, then tap <b>Cron Cat</b> and <b>Zombie Process</b> as tributes.'], hl: '.dl-hand [data-cid="kernel"], [data-act="summon"], .dl-row-m.me [data-cid="cron"], .dl-row-m.me [data-cid="zombie"]', allow: function (a) { return (is(a, 'summon', 'kernel') && !a.set) || is(a, 'trib'); }, done: function () { return onField(0, 'kernel') >= 0; } },
        { say: ['Naga Kernel muncul! Kucing Cron dan Proses Zombie sekarang ada di Graveyard kamu (ketuk tombol GY untuk melihat isinya kapan saja).', 'Kernel Dragon is out! Cron Cat and Zombie Process are now in your Graveyard (tap the GY button any time to see what\'s in it).'], hl: '.dl-side.me .dl-pile[data-act="gy"]', next: 1 },
        { say: ['Lawan ga punya unit sama sekali. Artinya kamu bisa <b>serang langsung</b> (direct attack): seluruh ATK jadi damage ke LP lawan. Masuk <b>battle</b>, ketuk Naga Kernel, lalu <b>serang langsung</b>.', 'Your opponent has no units at all. That means you can make a <b>direct attack</b>: the full ATK goes straight to their LP. Go to <b>battle</b>, tap Kernel Dragon, then <b>attack directly</b>.'], hl: '[data-act="battle"], .dl-row-m.me [data-cid="kernel"], [data-act="aim"], [data-act="direct"]', allow: function (a) { return is(a, 'battle') || is(a, 'aim', 'kernel') || is(a, 'attack', 'kernel'); }, done: function () { return S.p[1].lp <= 5000 && !S.busy; } },
        { say: ['3000 damage langsung! Serangan langsung adalah cara utama menghabisi LP lawan, makanya lawan biasanya menjaga field-nya tetap terisi.', '3000 damage, straight through! Direct attacks are the main way to finish an opponent, which is why players try to keep their field filled.'], hl: '.dl-side.op .dl-lp', next: 1 },
        { say: ['Catatan soal posisi: kamu boleh ubah posisi unit (serang ↔ bertahan) <b>sekali per giliran</b> di Main Phase, asal unit itu bukan baru dipanggil giliran ini dan belum menyerang. Unit tertutup bisa dibuka ke posisi serang (<b>Flip Summon</b>).', 'A note on positions: you may change a unit\'s position (attack ↔ defense) <b>once per turn</b> in a Main Phase, as long as it wasn\'t summoned this turn and hasn\'t attacked. A face-down unit can be flipped into attack position (<b>Flip Summon</b>).'], next: 1 },
        { say: ['Pelajaran 3 selesai! Terakhir: kartu Skrip dan Jebakan, yang sering jadi penentu duel.', 'Lesson 3 done! Last one: Script and Trap cards, which often decide a duel.'], next: 1, fin: 1 }
      ]
    },
    {
      t: ['Skrip dan Jebakan', 'Scripts and Traps'],
      sum: ['Pakai kartu Skrip di giliranmu, pasang Jebakan, lalu lihat jebakan itu bekerja di giliran lawan.', 'Use Script cards on your turn, set a Trap, then watch it go off on your opponent\'s turn.'],
      setup: function () {
        setupBoard({ turn: 5, me: { hand: ['rollback', 'overclock', 'honeypot'], mz: [['golem']] }, ai: { hand: ['patch', 'cron'], mz: [['shell']] } });
      },
      steps: [
        { say: ['Ada 3 jenis kartu. <b>Unit</b> (bingkai oranye) bertarung di field. <b>Skrip</b> (hijau, di TCG lain disebut Spell/Magic) diaktifkan di Main Phase giliranmu, efeknya langsung jalan. <b>Jebakan</b> (ungu, Trap) harus di-set tertutup dulu, lalu baru bisa aktif <b>mulai giliran lawan</b>.', 'There are 3 kinds of cards. <b>Units</b> (orange frame) fight on the field. <b>Scripts</b> (green, called Spells or Magic in other TCGs) are activated in your Main Phase and take effect right away. <b>Traps</b> (purple) must be set face-down first, and can only go off <b>from your opponent\'s turn onward</b>.'], hl: '.dl-hand', next: 1 },
        { say: ['Penyihir Shell lawan (ATK 2400) lebih kuat dari Golem kamu (1700). Pakai skrip <b>Rollback</b> untuk menghancurkannya: ketuk Rollback, <b>aktifkan</b>, lalu ketuk Penyihir Shell.', 'Your opponent\'s Shell Sorcerer (ATK 2400) is stronger than your Golem (1700). Use the script <b>Rollback</b> to destroy it: tap Rollback, <b>activate</b>, then tap Shell Sorcerer.'], hl: '.dl-hand [data-cid="rollback"], [data-act="activate"], .dl-row-m.op [data-cid="shell"]', allow: function (a) { return is(a, 'activate', 'rollback') || is(a, 'target', 'rollback'); }, done: function () { return inGy(1, 'shell'); } },
        { say: ['Sekarang pasang jebakan untuk giliran lawan nanti. Ketuk <b>Honeypot</b>, lalu <b>set</b>. Kartu tertutup di zona Skrip/Jebakan ga kelihatan isinya oleh lawan.', 'Now set a trap for your opponent\'s next turn. Tap <b>Honeypot</b>, then <b>set</b>. A face-down card in the Script/Trap zone keeps its identity hidden from your opponent.'], hl: '.dl-hand [data-cid="honeypot"], [data-act="setst"]', allow: function (a) { return is(a, 'setst', 'honeypot'); }, done: function () { return inSz(0, 'honeypot'); } },
        { say: ['Field lawan kosong, jadi waktunya serang langsung. Biar lebih sakit, aktifkan <b>Overclock</b> ke Golem (+1000 ATK sampai akhir giliran).', 'Your opponent\'s field is empty, so it\'s time for a direct attack. To make it hurt more, activate <b>Overclock</b> on the Golem (+1000 ATK until the end of the turn).'], hl: '.dl-hand [data-cid="overclock"], [data-act="activate"], .dl-row-m.me [data-cid="golem"]', allow: function (a) { return is(a, 'activate', 'overclock') || is(a, 'target', 'overclock'); }, done: function () { var i = onField(0, 'golem'); return i >= 0 && S.p[0].mz[i].boost > 0; } },
        { say: ['Golem sekarang ATK 2700. Masuk <b>battle</b> dan <b>serang langsung</b>!', 'The Golem now has 2700 ATK. Go to <b>battle</b> and <b>attack directly</b>!'], hl: '[data-act="battle"], .dl-row-m.me [data-cid="golem"], [data-act="aim"], [data-act="direct"]', allow: function (a) { return is(a, 'battle') || is(a, 'aim', 'golem') || is(a, 'attack', 'golem'); }, done: function () { return S.p[1].lp <= 5300 && !S.busy; } },
        { say: ['Mantap, 2700 damage. Sekarang <b>akhiri giliran</b> dan lihat apa yang terjadi kalau lawan menyerang ke arah jebakanmu.', 'Nice, 2700 damage. Now <b>end your turn</b> and see what happens when your opponent attacks into your trap.'], hl: '[data-act="end"], [data-act="main2"]', allow: function (a) { return is(a, 'end') || is(a, 'main2'); }, done: function () { return S.cur === 1; } },
        { say: ['Giliran lawan. Lawan memanggil Ksatria Patch (ATK 1800) dan menyerang Golem kamu (1700, Overclock sudah habis). Jebakanmu sudah di-set sejak giliran lalu, jadi sekarang bisa dipakai. Pilih <b>Honeypot</b>!', 'Your opponent\'s turn. They summon Patch Knight (ATK 1800) and attack your Golem (1700, the Overclock has worn off). Your trap was set last turn, so you can use it now. Choose <b>Honeypot</b>!'], hl: '[data-act="trap"]', allow: function (a) { return is(a, 'trap', 'honeypot'); }, opp: async function () { await oppSummon('patch', false); await oppAttack('patch', 'golem'); await oppEnd(); } },
        { say: ['Honeypot menghancurkan Ksatria Patch sebelum serangannya kena. Golem kamu selamat! Inilah serunya jebakan: lawan ga pernah tahu kartu tertutupmu itu apa.', 'Honeypot destroyed Patch Knight before its attack landed. Your Golem is safe! That\'s what makes traps fun: your opponent never knows what your face-down cards are.'], hl: '.dl-side.op .dl-pile[data-act="gy"]', next: 1 },
        { say: ['Pelajaran 4 selesai! Kamu sudah tahu dasar TCG: LP, fase, Normal dan Tribute Summon, posisi, battle, skrip, dan jebakan. Satu lagi: efek unit dan kejadian server, yang bikin tiap giliran beda.', 'Lesson 4 done! You know the TCG basics now: LP, phases, Normal and Tribute Summons, positions, battle, scripts, and traps. One more: unit effects and server events, which make every turn different.'], next: 1, fin: 1 }
      ]
    },
    {
      t: ['Efek unit dan kejadian server', 'Unit effects and server events'],
      sum: ['Pakai unit dengan efek khusus dan manfaatkan kejadian server acak yang mengubah aturan tiap giliran.', 'Use units with special effects and take advantage of the random server events that change the rules each turn.'],
      setup: function () {
        setupBoard({ turn: 5, me: { hand: ['cron', 'cache', 'golem'], gy: ['rollback'], deck: ['hawk', 'ping', 'pull', 'golem', 'cron'] }, ai: { hand: ['cron', 'hawk'], mz: [['portguard', 'def', false]] } });
        S.ev = 'rush';
        S.fx.push({ k: 'banner', p: 0 });
      },
      steps: [
        { say: ['Di duel lawan AI, tiap giliran dibuka dengan <b>kejadian server</b> acak yang berlaku 1 giliran saja. Kali ini <b>Jam sibuk</b>: kamu boleh Normal Summon <b>2 kali</b>. Ketuk label ⚡ di tengah papan kapan saja untuk membaca kejadiannya.', 'In a duel against the AI, every turn opens with a random <b>server event</b> that lasts that turn only. This time it\'s <b>Rush hour</b>: you may Normal Summon <b>twice</b>. Tap the ⚡ label in the middle of the board any time to read the event.'], hl: '.dl-ev', next: 1 },
        { say: ['Kartu unit bertanda <b>✦</b> punya <b>efek</b>. Kucing Cron: saat di-summon, ambil 1 kartu. Summon <b>Kucing Cron</b> sekarang.', 'Unit cards marked <b>✦</b> have an <b>effect</b>. Cron Cat: when summoned, draw 1 card. Summon <b>Cron Cat</b> now.'], hl: '.dl-hand [data-cid="cron"], [data-act="summon"]', allow: function (a) { return is(a, 'summon', 'cron') && !a.set; }, done: function () { return onField(0, 'cron') >= 0; } },
        { say: ['Efeknya jalan otomatis: kamu dapat Elang Paket. Efek Elang Paket itu <b>tembus</b>: kalau menyerang unit bertahan dan menang, lawan tetap kena selisihnya.', 'Its effect resolved on its own: you got Packet Hawk. Packet Hawk\'s effect is <b>piercing</b>: if it attacks a defending unit and wins, your opponent still takes the difference.'], hl: '.dl-hand [data-cid="hawk"]', next: 1 },
        { say: ['Biasanya jatah Normal Summon cuma 1, tapi Jam sibuk memberi 2. Summon <b>Rubah Cache</b>: efeknya mengambil kembali skrip terakhir dari Graveyard kamu.', 'Normally you only get 1 Normal Summon, but Rush hour gives you 2. Summon <b>Cache Fox</b>: its effect returns the most recent script in your Graveyard to your hand.'], hl: '.dl-hand [data-cid="cache"], [data-act="summon"]', allow: function (a) { return is(a, 'summon', 'cache') && !a.set; }, done: function () { return onField(0, 'cache') >= 0; } },
        { say: ['Rollback kembali ke tanganmu! Pakai untuk menghancurkan unit tertutup lawan: ketuk Rollback, <b>aktifkan</b>, lalu ketuk unit tertutup itu.', 'Rollback is back in your hand! Use it on your opponent\'s face-down unit: tap Rollback, <b>activate</b>, then tap that face-down unit.'], hl: '.dl-hand [data-cid="rollback"], [data-act="activate"], .dl-row-m.op .dl-card', allow: function (a) { return is(a, 'activate', 'rollback') || is(a, 'target', 'rollback'); }, done: function () { return inGy(1, 'portguard'); } },
        { say: ['Kejadian lain yang bisa muncul: <b>Lonjakan trafik</b> (semua ATK +500), <b>Insiden kritis</b> (damage battle 2x), <b>Change freeze</b> (skrip dilarang), <b>Audit keamanan</b> (kartu tertutup kelihatan), <b>Hari deploy</b> (draw tambahan), dan <b>Patch Tuesday</b> (+500 LP). Baca kejadiannya di awal giliran, lalu atur strategimu.', 'Other events that can show up: <b>Traffic spike</b> (all ATK +500), <b>Critical incident</b> (battle damage x2), <b>Change freeze</b> (no scripts), <b>Security audit</b> (face-down cards revealed), <b>Deploy day</b> (extra draw), and <b>Patch Tuesday</b> (+500 LP). Read the event at the start of a turn, then plan around it.'], hl: '.dl-ev', next: 1 },
        { say: ['Semua pelajaran selesai! Sekarang coba <b>duel lawan AI</b>. Mode bantuan memberi petunjuk tiap langkah, dan bagian <b>aturan</b> punya tabel padanan istilah dengan Yu-Gi-Oh! asli.', 'All lessons done! Now try a <b>duel against the AI</b>. Help mode gives you hints along the way, and the <b>rules</b> page has a table matching the terms to the real Yu-Gi-Oh!.'], next: 1, fin: 1 }
      ]
    }
  ];
  function curStep() { return S && S.lesson != null ? LESSONS[S.lesson].steps[S.step] : null; }
  function startLesson(i) {
    LESSONS[i].setup();
    S.lesson = i; S.step = 0;
    view = 'game';
    render();
    scrollTop();
  }
  function advance() {
    S.step++;
    var st = curStep();
    render();
    if (st && st.opp) runOpp(st);
  }
  async function runOpp(st) {
    S.busy = true;
    render();
    await pause(900);
    await st.opp();
    S.busy = false;
    advance();
  }
  function progress() {
    var st = curStep();
    if (st && st.done && st.done()) advance();
  }
  function finishLesson() {
    var done = store.get('lessons', []);
    if (done.indexOf(S.lesson) < 0) { done.push(S.lesson); store.set('lessons', done); }
  }
  function gate(a) {
    var st = curStep();
    if (!st) return true;
    if (st.allow && st.allow(a)) return true;
    toast(st.next ? tr('Baca dulu, lalu ketuk "lanjut".', 'Read this first, then tap "next".') : tr('Ikuti petunjuk di kotak pelajaran dulu ya.', 'Follow the lesson box first.'));
    return false;
  }

  // ---------- duel ----------
  function startDuel() {
    newState('duel');
    S.p[0].deck = shuffle(DECK).map(inst);
    S.p[1].deck = shuffle(DECK).map(inst);
    draw(0, 5); draw(1, 5);
    var first = Math.random() < 0.5 ? 0 : 1;
    S.ai = [pickStyle(), pickStyle()];
    log(first === 0 ? tr('Lempar koin: kamu jalan duluan.', 'Coin toss: you go first.') : tr('Lempar koin: AI jalan duluan.', 'Coin toss: the AI goes first.'));
    var sy = STYLES[S.ai[1]];
    log('🤖 ' + tr('Gaya AI duel ini: ', 'AI style this duel: ') + L(sy.n) + ' (' + L(sy.d) + ').', 1);
    view = 'game';
    startTurn(first);
    render();
    scrollTop();
    if (first === 1) aiTurn(1);
  }

  // ---------- online (peer-to-peer) ----------
  // Lockstep: a seed from the host shuffles both decks and drives every
  // random roll, and each side replays the other's actions as player 1.
  var PROTO = 4;
  var ROOM_PREFIX = 'rifkiaz-stackduel-';
  var CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var net = null;
  function newCode() { var c = ''; for (var i = 0; i < 5; i++) c += CODE_CH[Math.floor(Math.random() * CODE_CH.length)]; return c; }
  function cleanCode(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); }
  function roomLink(code) { return location.origin + location.pathname + '#room=' + code; }
  function loadPeer() {
    if (window.Peer) return Promise.resolve();
    return new Promise(function (res, rej) {
      var sc = document.createElement('script');
      sc.src = root.dataset.peerjs;
      if (root.dataset.peerjsSri) { sc.integrity = root.dataset.peerjsSri; sc.crossOrigin = 'anonymous'; }
      sc.onload = function () { window.Peer ? res() : rej(new Error('peerjs')); };
      sc.onerror = function () { rej(new Error('peerjs')); };
      document.head.appendChild(sc);
    });
  }
  // window.STACKDUEL_PEER lets an automated test point PeerJS at a local
  // signaling server; normally the free public PeerJS server is used.
  function peerOpts() { return window.STACKDUEL_PEER || { debug: 0 }; }
  function freshNet(host, code) {
    netClose();
    net = { host: host, code: code, st: 'loading', err: null, open: false, q: [], box: { trap: [], discard: [] }, waits: {}, pumping: false };
    return net;
  }
  function netClose() {
    var n = net;
    net = null;
    if (!n) return;
    try { if (n.open) n.conn.send({ t: 'bye' }); } catch (e) { /* closing anyway */ }
    clearTimeout(n.jt);
    setTimeout(function () { try { if (n.conn) n.conn.close(); if (n.peer) n.peer.destroy(); } catch (e) { /* already gone */ } }, 150);
  }
  function netFail(n, type) {
    if (net !== n) return;
    n.st = 'error'; n.err = type; n.open = false;
    try { if (n.peer) n.peer.destroy(); } catch (e) { /* ignore */ }
    if (S && S.mode === 'online' && view === 'game') { S.netLost = true; render(); return; }
    view = 'online';
    render();
  }
  function netLost() {
    var n = net;
    if (!n || !n.open) return;
    n.open = false;
    if (S && S.mode === 'online' && view === 'game') {
      S.netLost = true;
      toast(tr('Koneksi dengan lawan terputus.', 'The connection to your opponent was lost.'));
      render();
    } else netFail(n, 'lost');
  }
  function hostRoom(tries) {
    var n = freshNet(true, newCode());
    view = 'online'; render(); scrollTop();
    loadPeer().then(function () {
      if (net !== n) return;
      var peer = n.peer = new window.Peer(ROOM_PREFIX + n.code, peerOpts());
      peer.on('open', function () { if (net !== n) return; n.st = 'wait'; render(); });
      peer.on('connection', function (conn) {
        if (net !== n) return;
        if (n.conn) { conn.on('open', function () { conn.send({ t: 'full' }); setTimeout(function () { conn.close(); }, 400); }); return; }
        wire(n, conn);
      });
      // The signaling link may drop while waiting (phone sleep); reconnect so
      // the room code keeps working. An open duel doesn't need it any more.
      peer.on('disconnected', function () { if (net === n && !n.conn) { try { peer.reconnect(); } catch (e) { /* error event follows */ } } });
      peer.on('error', function (e) {
        if (net !== n) return;
        if (e.type === 'unavailable-id' && (tries || 0) < 3) return hostRoom((tries || 0) + 1);
        if (n.open && e.type !== 'peer-unavailable') return;
        netFail(n, e.type || 'network');
      });
    }, function () { netFail(n, 'load'); });
  }
  function joinRoom(code) {
    code = cleanCode(code);
    if (code.length !== 5) return toast(tr('Kode room terdiri dari 5 huruf/angka.', 'A room code has 5 letters/digits.'));
    var n = freshNet(false, code);
    view = 'online'; render(); scrollTop();
    loadPeer().then(function () {
      if (net !== n) return;
      var peer = n.peer = new window.Peer(peerOpts());
      peer.on('open', function () {
        if (net !== n) return;
        n.st = 'joining'; render();
        wire(n, peer.connect(ROOM_PREFIX + code, { reliable: true, serialization: 'json' }));
        n.jt = setTimeout(function () { if (net === n && !n.open) netFail(n, 'timeout'); }, 20000);
      });
      peer.on('error', function (e) { if (net === n && !(n.open && e.type === 'network')) netFail(n, e.type || 'network'); });
    }, function () { netFail(n, 'load'); });
  }
  function wire(n, conn) {
    n.conn = conn;
    conn.on('open', function () {
      if (net !== n) return;
      n.open = true; clearTimeout(n.jt);
      if (n.host) startNet();
      else { n.st = 'syncing'; render(); }
    });
    conn.on('data', function (d) { if (net === n) onData(d); });
    conn.on('close', function () { if (net === n) netLost(); });
    conn.on('error', function () { if (net === n) netLost(); });
  }
  function send(o) { if (net && net.open) { try { net.conn.send(o); } catch (e) { netLost(); } } }
  function out(m) { if (online()) send({ t: 'act', g: S.gid, m: m }); }
  function startNet() {
    var seed = Math.floor(Math.random() * 4294967296);
    send({ t: 'start', v: PROTO, seed: seed });
    startOnline(seed);
  }
  function onData(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'start') {
      if (d.v !== PROTO) return netFail(net, 'version');
      startOnline(d.seed);
    } else if (d.t === 'again') {
      if (net.host) startNet();
    } else if (d.t === 'act') {
      if (!online() || d.g !== S.gid || !d.m) return;
      if (d.m.a === 'trap' || d.m.a === 'discard') put(d.m.a, d.m);
      else { net.q.push(d.m); pump(); }
    } else if (d.t === 'full') netFail(net, 'full');
    else if (d.t === 'bye') netLost();
  }
  // Answers to a prompt (trap, discard) go to a mailbox the engine awaits;
  // everything else is replayed in order.
  function put(k, m) {
    var w = net.waits[k];
    if (w) { delete net.waits[k]; w(m); } else net.box[k].push(m);
  }
  function take(k) {
    var n = net;
    if (!n) return new Promise(function () {});
    if (n.box[k].length) return Promise.resolve(n.box[k].shift());
    return new Promise(function (r) { n.waits[k] = r; });
  }
  async function pump() {
    var n = net;
    if (!n || n.pumping) return;
    n.pumping = true;
    var g = S;
    while (net === n && S === g && n.q.length) {
      var m = n.q.shift();
      try { await applyRemote(m); } catch (e) { desync(); }
      if (S === g) { render(); progress(); }
    }
    if (S === g) n.pumping = false;
  }
  function applyRemote(m) {
    var P = S.p[1];
    if (S.over) return;
    if (S.cur !== 1) return desync();
    switch (m.a) {
      case 'summon': doSummon(1, P.hand[m.h].uid, !!m.set, (m.tribs || []).map(function (i) { return P.mz[i].uid; })); return;
      case 'spell': useSpell(1, (m.z === 's' ? P.sz[m.i] : P.hand[m.i]).uid, m.tg ? { p: 1 - m.tg.p, z: m.tg.z, i: m.tg.i } : undefined); return;
      case 'setst': doSetST(1, P.hand[m.h].uid); return;
      case 'pos': doPos(1, m.i); return;
      case 'phase': setPhase(m.ph); return;
      case 'attack':
        S.busy = true; render();
        return attack(1, m.ai, m.ti).then(function () { S.busy = false; if (S.battleOver && !S.over) setPhase('main2'); });
      case 'end':
        if (m.h && m.h !== sig(1)) desync();
        return endTurn();
    }
  }
  // Short summary of the board from one player's side, sent with every end
  // of turn so a desync shows up instead of silently splitting the game.
  function sig(me) {
    var out2 = [S.turn, S.ev || ''];
    [me, 1 - me].forEach(function (pi) {
      var P = S.p[pi];
      out2.push(P.lp, P.deck.length, P.hand.map(function (c) { return c.id; }).join('.'), P.gy.length,
        P.mz.map(function (c) { return c ? c.id + c.pos : '-'; }).join('.'), P.sz.map(function (c) { return c ? c.id : '-'; }).join('.'));
    });
    return out2.join('|');
  }
  function desync() {
    if (!S || S.desync) return;
    S.desync = true;
    toast(tr('Papan kalian tidak sinkron. Mulai duel baru ya.', 'Your boards got out of sync. Please start a new duel.'));
  }
  function startOnline(seed) {
    var n = net;
    n.q = []; n.box = { trap: [], discard: [] }; n.waits = {}; n.pumping = false; n.st = 'play';
    newState('online');
    S.rng = mulberry(seed); S.gid = seed;
    var h = n.host ? 0 : 1;
    S.p[h].deck = shuffle(DECK, S.rng).map(inst);
    S.p[1 - h].deck = shuffle(DECK, S.rng).map(inst);
    draw(h, 5); draw(1 - h, 5);
    var first = S.rng() < 0.5 ? h : 1 - h;
    log(first === 0 ? tr('Lempar koin: kamu jalan duluan.', 'Coin toss: you go first.') : tr('Lempar koin: lawan jalan duluan.', 'Coin toss: your opponent goes first.'));
    view = 'game';
    startTurn(first);
    render();
    scrollTop();
  }
  function netErrText(t) {
    return ({
      'peer-unavailable': tr('Room tidak ditemukan. Cek lagi kodenya, atau mungkin pembuat room sudah menutup halamannya.', 'Room not found. Check the code, or the host may have closed the page.'),
      full: tr('Room ini sudah berisi 2 pemain.', 'This room already has 2 players.'),
      timeout: tr('Ga bisa tersambung ke lawan. Coba lagi, atau pakai jaringan lain (beberapa jaringan kantor/kampus memblokir koneksi langsung).', 'Couldn\'t reach your opponent. Try again, or switch networks (some office/campus networks block direct connections).'),
      load: tr('Gagal memuat modul online. Cek koneksi internet kamu.', 'Couldn\'t load the online module. Check your internet connection.'),
      'browser-incompatible': tr('Browser ini tidak mendukung WebRTC.', 'This browser doesn\'t support WebRTC.'),
      version: tr('Versi game kalian beda. Muat ulang halaman di kedua perangkat.', 'You\'re running different versions of the game. Reload the page on both devices.'),
      lost: tr('Koneksi dengan lawan terputus.', 'The connection to your opponent was lost.')
    })[t] || tr('Ga bisa terhubung ke server sinyal. Cek koneksi internet lalu coba lagi.', 'Couldn\'t reach the signaling server. Check your connection and try again.');
  }
  function lobbyHTML() {
    var n = net, h = '';
    if (!n) return '';
    if (n.st === 'error') {
      h = '<p class="dl-ask dl-alert">' + esc(netErrText(n.err)) + '</p><div class="dl-btns">' +
        (n.host ? '<button type="button" class="dl-primary" data-act="host">' + tr('buat room baru', 'create a new room') + '</button>' : '<button type="button" class="dl-primary" data-act="rejoin">' + tr('coba lagi', 'try again') + '</button>') +
        '<button type="button" data-act="menu">menu</button></div>';
    } else if (n.host && n.st === 'wait') {
      h = '<p class="dl-sub">' + tr('Kirim link ini ke temanmu, atau minta dia buka Stack Duel lalu masukkan kodenya.', 'Send this link to your friend, or have them open Stack Duel and enter the code.') + '</p>' +
        '<p class="dl-code" aria-label="' + esc(tr('kode room', 'room code')) + '">' + n.code + '</p>' +
        '<input class="dl-link-in" type="text" readonly value="' + esc(roomLink(n.code)) + '" aria-label="' + esc(tr('link room', 'room link')) + '">' +
        '<div class="dl-btns"><button type="button" class="dl-primary" data-act="copylink">' + tr('salin link', 'copy link') + '</button>' +
        (navigator.share ? '<button type="button" data-act="sharelink">' + tr('bagikan', 'share') + '</button>' : '') + '</div>' +
        '<p class="dl-wait dl-netwait">' + tr('menunggu lawan bergabung…', 'waiting for an opponent…') + '</p>' +
        '<p class="dl-sub">' + tr('Biarkan halaman ini tetap terbuka. Duel mulai otomatis begitu temanmu masuk.', 'Keep this page open. The duel starts as soon as your friend joins.') + '</p>';
    } else {
      var msg = n.st === 'joining' ? tr('Bergabung ke room ' + n.code + '…', 'Joining room ' + n.code + '…') :
        n.st === 'syncing' ? tr('Tersambung! Menyiapkan duel…', 'Connected! Setting up the duel…') :
          tr('Menghubungkan ke server sinyal…', 'Connecting to the signaling server…');
      h = '<p class="dl-wait dl-netwait">' + msg + '</p>';
    }
    return '<div class="dl-top"><button type="button" class="dl-link" data-act="menu">← menu</button></div><section class="dl-rules dl-online"><h2 class="dl-ph">' + tr('duel online', 'online duel') + (n.host ? tr(' · kamu pembuat room', ' · you are the host') : '') + '</h2>' + h + '</section>';
  }
  function netLostHTML() {
    if (!online() || !S.netLost || S.over) return '';
    return '<section class="dl-over is-lose"><p class="dl-over-h">' + tr('Koneksi terputus', 'Connection lost') + '</p><p class="dl-sub">' +
      tr('Lawan menutup halaman atau jaringannya putus. Duel ini ga bisa dilanjutkan.', 'Your opponent closed the page or lost their connection. This duel can\'t continue.') +
      '</p><div class="dl-btns"><button type="button" class="dl-primary" data-act="host">' + tr('buat room baru', 'create a new room') + '</button><button type="button" data-act="menu">menu</button></div></section>';
  }

  // ---------- rendering ----------
  function svg(id, cls) {
    return '<svg class="' + (cls || 'dl-ico') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + ART[id] + '</svg>';
  }
  function cardFace(id, extra) {
    var d = C[id];
    var stat = d.k === 'unit' ? '<span class="dl-cs"><b>' + (extra && extra.atk != null ? extra.atk : d.atk) + '</b>/' + d.def + '</span>' :
      '<span class="dl-cs">' + L(KIND[d.k]) + '</span>';
    return '<span class="dl-cn">' + esc(name(id)) + '</span>' +
      (d.k === 'unit' ? '<span class="dl-lv">' + (d.e ? '<i class="dl-fxb" title="' + esc(tr('unit efek', 'effect unit')) + '">✦</i>' : '') + 'Lv' + d.lv + '</span>' : '') +
      '<span class="dl-art">' + svg(id) + '</span>' + stat;
  }
  var BACK = '<span class="dl-back" aria-hidden="true">❯_</span>';
  function cardBtn(opts) {
    // opts: c, p, z, i, down, def, cls, label
    var c = opts.c, d = C[c.id];
    var cls = 'dl-card k-' + (opts.down ? 'down' : d.k) + (opts.def ? ' is-def' : '') + (opts.cls || '');
    if (S.sel === c.uid && opts.p === 0) cls += ' is-sel';
    var extra = {};
    if (opts.z === 'm' && atkOf(c) !== C[c.id].atk) { extra.atk = atkOf(c); cls += ' is-boost'; }
    var aria = opts.down ? (opts.z === 'h' ? tr('kartu lawan', 'opponent card') : tr('kartu tertutup', 'face-down card')) : name(c.id);
    if (opts.down && opts.p === 0) aria = name(c.id) + tr(' (tertutup)', ' (face-down)');
    return '<button type="button" class="' + cls + '" data-act="card" data-p="' + opts.p + '" data-z="' + opts.z + '" data-i="' + opts.i + '" data-uid="' + c.uid + '"' +
      (opts.down && opts.p === 1 ? '' : ' data-cid="' + c.id + '"') + ' aria-label="' + esc(aria) + '">' +
      (opts.down ? BACK + (opts.p === 0 ? '<span class="dl-peek">' + esc(name(c.id)) + '</span>' : '') : cardFace(c.id, extra)) + '</button>';
  }
  function isTarget(p, z, i) {
    var pd = S.pend;
    if (!pd) return false;
    if (pd.k === 'trib') return p === 0 && z === 'm' && !!S.p[0].mz[i];
    if (pd.k === 'target') return validTarget(0, pd.fx, p, z, i);
    if (pd.k === 'aim') return p === 1 && z === 'm' && !!S.p[1].mz[i];
    if (pd.k === 'discard') return p === 0 && z === 'h';
    return false;
  }
  function rowHTML(p, z) {
    var P = S.p[p], arr = z === 'm' ? P.mz : P.sz, h = '';
    for (var i = 0; i < ZONES; i++) {
      var c = arr[i], cls = 'dl-zone' + (isTarget(p, z, i) ? ' is-target' : '');
      if (S.pend && S.pend.k === 'trib' && c && S.pend.chosen.indexOf(c.uid) >= 0) cls += ' is-picked';
      h += '<div class="' + cls + '">' + (c ? cardBtn({ c: c, p: p, z: z, i: i, down: !c.face && z === 'm' || z === 's' && !ev('audit'), cls: z === 's' && ev('audit') ? ' is-reveal' : '', def: z === 'm' && c.pos === 'def' }) : '') + '</div>';
    }
    return '<div class="dl-row dl-row-' + z + ' ' + (p ? 'op' : 'me') + '" aria-label="' + esc((p ? tr('Lawan: ', 'Opponent: ') : tr('Kamu: ', 'You: ')) + (z === 'm' ? tr('zona unit', 'unit zones') : tr('zona skrip/jebakan', 'script/trap zones'))) + '">' + h + '</div>';
  }
  function sideHTML(p) {
    var P = S.p[p], pct = Math.max(0, Math.min(100, P.lp / START_LP * 100));
    return '<div class="dl-side ' + (p ? 'op' : 'me') + (S.cur === p && !S.over ? ' is-turn' : '') + '">' +
      '<span class="dl-who">' + (p ? oppLow() : tr('kamu', 'you')) + (p && S.mode === 'duel' && S.ai ? ' <small class="dl-style" title="' + esc(L(STYLES[S.ai[1]].d)) + '">' + esc(L(STYLES[S.ai[1]].n).toLowerCase()) + '</small>' : '') + '</span>' +
      '<div class="dl-lp" data-p="' + p + '"><span>LP <b>' + P.lp + '</b></span><i style="width:' + pct + '%"></i></div>' +
      '<span class="dl-pile" title="deck">' + tr('deck ', 'deck ') + P.deck.length + '</span>' +
      (p ? '<span class="dl-pile">' + tr('tangan ', 'hand ') + P.hand.length + '</span>' : '') +
      '<button type="button" class="dl-pile" data-act="gy" data-p="' + p + '">GY ' + P.gy.length + '</button>' +
      '</div>';
  }
  function phaseHTML() {
    var chips = PHASES.map(function (ph) {
      return '<li class="' + (S.phase === ph[0] ? 'is-on' : '') + '">' + ph[1] + '</li>';
    }).join('');
    var btns = '';
    var mine = S.cur === 0 && !S.over && !S.busy;
    if (mine && S.phase === 'main1') btns += '<button type="button" data-act="battle"' + (S.turn === 1 ? ' disabled title="' + esc(tr('Giliran pertama ga boleh menyerang', 'No attacks on the first turn')) + '"' : '') + '>battle →</button>';
    if (mine && S.phase === 'battle') btns += '<button type="button" data-act="main2">main 2</button>';
    if (mine && S.phase !== 'end') btns += '<button type="button" class="dl-primary" data-act="end">' + tr('akhiri giliran', 'end turn') + '</button>';
    if (!mine && !S.over) btns += '<span class="dl-wait">' + (S.cur === 1 ? (online() ? tr('giliran lawan…', 'opponent\'s turn…') : tr('giliran AI…', 'AI\'s turn…')) : '…') + '</span>';
    var evc = S.ev ? '<button type="button" class="dl-ev ev-' + S.ev + '" data-act="evinfo" title="' + esc(L(EVENTS[S.ev].d)) + '">⚡ ' + esc(L(EVENTS[S.ev].n)) + '</button>' : '';
    return '<div class="dl-mid"><span class="dl-turn ' + (S.cur ? 'op' : 'me') + '"><i aria-hidden="true"></i>' + (S.over ? tr('giliran ', 'turn ') : S.cur ? (online() ? tr('lawan · ', 'opponent · ') : tr('AI · ', 'AI · ')) : tr('kamu · ', 'you · ')) + S.turn + '</span>' + evc + '<ol class="dl-phases" aria-label="' + esc(tr('Fase', 'Phases')) + '">' + chips + '</ol><div class="dl-acts">' + btns + '</div></div>';
  }
  function handHTML() {
    var P = S.p[0];
    var cards = P.hand.map(function (c, i) { return cardBtn({ c: c, p: 0, z: 'h', i: i, cls: isTarget(0, 'h', i) ? ' is-target' : '' }); }).join('');
    return '<div class="dl-hand" aria-label="' + esc(tr('Kartu di tanganmu', 'Cards in your hand')) + '">' + (cards || '<span class="dl-empty">' + tr('tangan kosong', 'no cards in hand') + '</span>') + '</div>';
  }
  function infoHTML(id, extra) {
    var d = C[id];
    var head = '<div class="dl-info"><div class="dl-big k-' + d.k + '">' + cardFace(id, extra) + '</div><div class="dl-txt">' +
      '<h3>' + esc(name(id)) + '</h3><p class="dl-kind">' + L(KIND[d.k]) + (d.k === 'unit' ? (d.e ? tr(' efek', ' · effect') : tr(' normal', ' · normal')) : '') + ' <span>(' + (d.k === 'unit' ? (d.e ? 'Effect ' : 'Normal ') : '') + KIND_ALT[d.k] + ')</span>' +
      (d.k === 'unit' ? ' · Level ' + d.lv + (tribNeed(d.lv) ? tr(' · butuh ' + tribNeed(d.lv) + ' tumbal', ' · needs ' + tribNeed(d.lv) + ' tribute' + (tribNeed(d.lv) > 1 ? 's' : '')) : '') : '') + '</p>';
    if (d.k === 'unit') head += '<p class="dl-stat">ATK <b>' + (extra && extra.atk != null ? extra.atk : d.atk) + '</b> · DEF <b>' + d.def + '</b></p>' + (d.e ? '<p class="dl-eff">✦ ' + esc(L(d.e)) + '</p>' : '') + '<p class="dl-flav">' + esc(L(d.f)) + '</p>';
    else head += '<p class="dl-eff">' + esc(L(d.d)) + '</p>';
    return head + '</div></div>';
  }
  function btn(act, label, reason, extra) {
    return '<button type="button" data-act="' + act + '"' + (extra || '') + (reason ? ' disabled' : '') + '>' + label + '</button>' + (reason ? '<span class="dl-why">' + esc(reason) + '</span>' : '');
  }
  function hintText() {
    if (S.over) return '';
    if (S.cur !== 0) return online() ? tr('Lawan sedang jalan. Perhatikan log di bawah.', 'Your opponent is playing. Keep an eye on the log below.') : tr('AI sedang jalan. Perhatikan log di bawah.', 'The AI is playing. Keep an eye on the log below.');
    var P = S.p[0], tips = [];
    if (S.phase === 'main1' || S.phase === 'main2') {
      var canSum = P.hand.some(function (c) { return C[c.id].k === 'unit' && !summonReason(0, c); });
      if (canSum) tips.push(tr('Kamu masih punya jatah Normal Summon. Ketuk unit di tanganmu.', 'You still have your Normal Summon. Tap a unit in your hand.'));
      else if ((P.ns || 0) < nsMax() && P.hand.some(function (c) { return C[c.id].k === 'unit'; })) tips.push(tr('Unit di tanganmu belum bisa dipanggil (cek tumbal yang dibutuhkan).', 'The units in your hand can\'t be summoned yet (check how many tributes they need).'));
      if (P.hand.some(function (c) { return C[c.id].k === 'skrip' && !spellReason(0, c); })) tips.push(tr('Ada skrip yang bisa diaktifkan sekarang.', 'You have a script you can activate now.'));
      if (P.hand.some(function (c) { return C[c.id].k === 'jebakan'; }) && P.sz.indexOf(null) >= 0) tips.push(tr('Set jebakan sekarang supaya siap di giliran lawan.', 'Set a trap now so it\'s ready on your opponent\'s turn.'));
      if (S.phase === 'main1' && S.turn > 1 && P.mz.some(function (m, i) { return m && m.face && m.pos === 'atk' && !m.att; })) tips.push(tr('Kalau sudah siap, ketuk "battle" untuk menyerang.', 'When you\'re ready, tap "battle" to attack.'));
      if (S.turn === 1) tips.push(tr('Giliran pertama ga boleh menyerang.', 'No attacks on the first turn.'));
    } else if (S.phase === 'battle') {
      var att = P.mz.some(function (m, i) { return m && !atkReason(0, i); });
      if (att) tips.push(count(S.p[1].mz) ? tr('Ketuk unitmu yang posisi serang, lalu pilih target. Bandingkan ATK-mu dengan ATK/DEF target.', 'Tap one of your attack-position units, then pick a target. Compare your ATK with the target\'s ATK/DEF.') : tr('Field lawan kosong: serang langsung!', 'Your opponent\'s field is empty: attack directly!'));
      else tips.push(tr('Ga ada unit yang bisa menyerang lagi. Lanjut ke Main 2 atau akhiri giliran.', 'No unit can attack anymore. Move to Main 2 or end your turn.'));
    }
    if (!tips.length) tips.push(tr('Kalau sudah selesai, ketuk "akhiri giliran".', 'When you\'re done, tap "end turn".'));
    return tips.join(' ');
  }
  function panelHTML() {
    var pd = S.pend, h = '';
    if (S.over) return '';
    if (pd) {
      if (pd.k === 'trib') h = '<p class="dl-ask">' + tr('Pilih ' + pd.need + ' unit kamu di field sebagai tumbal (' + pd.chosen.length + '/' + pd.need + ').', 'Choose ' + pd.need + ' of your units on the field as tributes (' + pd.chosen.length + '/' + pd.need + ').') + '</p>' + btn('cancel', tr('batal', 'cancel'));
      else if (pd.k === 'target') {
        var tx = { rollback: tr('Pilih unit lawan yang mau dihancurkan.', 'Choose the opponent\'s unit to destroy.'), overclock: tr('Pilih unit kamu yang terbuka.', 'Choose one of your face-up units.'), clearcache: tr('Pilih kartu tertutup lawan di zona skrip/jebakan.', 'Choose a face-down card in the opponent\'s script/trap zone.'), restore: tr('Pilih unit di Graveyard kamu:', 'Choose a unit from your Graveyard:'), kill9: tr('Pilih unit lawan yang terbuka dengan ATK 1800 atau kurang.', 'Choose a face-up opponent unit with 1800 ATK or less.') }[pd.fx];
        h = '<p class="dl-ask">' + tx + '</p>';
        if (pd.fx === 'restore') {
          h += '<div class="dl-list">' + S.p[0].gy.map(function (g, i) { return C[g.id].k === 'unit' ? '<button type="button" data-act="gypick" data-i="' + i + '">' + esc(name(g.id)) + ' <small>ATK ' + C[g.id].atk + '</small></button>' : ''; }).join('') + '</div>';
        }
        h += btn('cancel', tr('batal', 'cancel'));
      } else if (pd.k === 'aim') {
        var A = S.p[0].mz[pd.i];
        h = '<p class="dl-ask">' + (count(S.p[1].mz) ? tr('Ketuk unit lawan yang mau diserang ' + name(A.id) + ' (ATK ' + atkOf(A) + ').', 'Tap the opponent\'s unit for ' + name(A.id) + ' (ATK ' + atkOf(A) + ') to attack.') : tr('Lawan ga punya unit. Serang langsung!', 'Your opponent has no units. Attack directly!')) + '</p>' +
          (count(S.p[1].mz) ? '' : '<button type="button" class="dl-primary" data-act="direct">' + tr('serang langsung', 'attack directly') + ' (' + atkOf(A) + ')</button>') + btn('cancel', tr('batal', 'cancel'));
      } else if (pd.k === 'trap') {
        var AT = S.p[1].mz[pd.ai];
        var tgt = pd.ti >= 0 ? S.p[0].mz[pd.ti] : null;
        h = '<p class="dl-ask dl-alert">' + tr(name(AT.id) + ' (ATK ' + atkOf(AT) + ') menyerang ' + (tgt ? name(tgt.id) : 'kamu langsung') + '! Aktifkan jebakan?', name(AT.id) + ' (ATK ' + atkOf(AT) + ') is attacking ' + (tgt ? 'your ' + name(tgt.id) : 'you directly') + '! Spring a trap?') + '</p><div class="dl-list">' +
          pd.list.map(function (si) { var t = S.p[0].sz[si]; return '<button type="button" class="dl-primary" data-act="trap" data-i="' + si + '">' + esc(name(t.id)) + '</button><span class="dl-why">' + esc(L(C[t.id].d)) + '</span>'; }).join('') +
          '<button type="button" data-act="notrap">' + tr('jangan', 'don\'t') + '</button></div>';
      } else if (pd.k === 'discard') h = '<p class="dl-ask">' + tr('Tanganmu lebih dari ' + HAND_MAX + ' kartu. Ketuk 1 kartu di tangan untuk dibuang ke Graveyard.', 'You have more than ' + HAND_MAX + ' cards. Tap 1 card in your hand to discard it to the Graveyard.') + '</p>';
      return '<section class="dl-panel is-ask is-dock" aria-live="polite">' + h + '</section>';
    }
    if (S.gyView != null) {
      var G = S.p[S.gyView].gy;
      h = '<h3 class="dl-ph">Graveyard ' + (S.gyView ? oppLow() : tr('kamu', 'yours')) + ' (' + G.length + ')</h3>' +
        (G.length ? '<div class="dl-list">' + G.slice().reverse().map(function (g) { return '<button type="button" data-act="peek" data-id="' + g.id + '">' + esc(name(g.id)) + '</button>'; }).join('') + '</div>' : '<p class="dl-sub">' + tr('Masih kosong.', 'Still empty.') + '</p>') +
        (S.peek ? infoHTML(S.peek) : '') + btn('close', tr('tutup', 'close'));
      return '<section class="dl-panel">' + h + '</section>';
    }
    var f = S.sel != null ? (findUid(0, S.sel) || findUid(1, S.sel)) : null;
    if (f) {
      var owner = findUid(0, S.sel) ? 0 : 1, c = f.c, d = C[c.id];
      if (owner === 1 && (f.z === 's' || !c.face)) {
        h = '<p class="dl-sub">' + (f.z === 's' ? tr('Kartu tertutup lawan di zona skrip/jebakan. Bisa jadi jebakan!', 'A face-down card in the opponent\'s script/trap zone. Could be a trap!') : tr('Unit tertutup lawan di posisi bertahan. Isinya baru kelihatan saat diserang.', 'A face-down opponent unit in defense position. You\'ll see what it is once it\'s attacked.')) + '</p>';
      } else {
        h = infoHTML(c.id, f.z === 'm' && atkOf(c) !== C[c.id].atk ? { atk: atkOf(c) } : null);
        if (f.z === 'm') h += '<p class="dl-sub">' + tr('Posisi: ', 'Position: ') + (c.pos === 'atk' ? tr('serang', 'attack') : tr('bertahan', 'defense')) + (c.face ? '' : tr(' (tertutup)', ' (face-down)')) + (c.att ? tr(' · sudah menyerang', ' · already attacked') : '') + '</p>';
        if (owner === 0) {
          var acts = '';
          if (f.z === 'h') {
            if (d.k === 'unit') {
              var r = summonReason(0, c);
              acts += btn('summon', tr('summon (serang)', 'summon (attack)'), r) + btn('setm', tr('set (bertahan tertutup)', 'set (face-down defense)'), r);
            } else if (d.k === 'skrip') {
              acts += btn('activate', tr('aktifkan', 'activate'), spellReason(0, c)) + btn('setst', 'set', setReason(0));
            } else acts += btn('setst', 'set', setReason(0)) + '<span class="dl-why">' + tr('Jebakan aktif mulai giliran lawan, saat unit lawan menyerang.', 'Traps can go off from your opponent\'s turn, when one of their units attacks.') + '</span>';
          } else if (f.z === 'm') {
            if (S.phase === 'battle') acts += btn('aim', tr('serang', 'attack'), atkReason(0, f.i));
            else acts += btn('pos', !c.face ? tr('buka (Flip Summon)', 'flip face-up (Flip Summon)') : (c.pos === 'atk' ? tr('ubah ke bertahan', 'switch to defense') : tr('ubah ke serang', 'switch to attack')), posReason(0, f.i));
          } else if (f.z === 's') {
            if (d.k === 'skrip') acts += btn('activate', tr('aktifkan', 'activate'), spellReason(0, c));
            else acts += '<span class="dl-why">' + (c.t < S.turn ? tr('Siap. Akan ditawarkan saat lawan menyerang.', 'Ready. You\'ll be offered it when your opponent attacks.') : tr('Baru di-set giliran ini, aktif mulai giliran lawan.', 'Set this turn; it can go off from your opponent\'s turn.')) + '</span>';
          }
          // Buttons go first and the panel docks to the bottom of the
          // screen, so actions are reachable without scrolling down.
          if (acts) return '<section class="dl-panel is-dock"><div class="dl-btns dl-dock-btns">' + acts + '<button type="button" class="dl-link" data-act="unsel">' + tr('tutup', 'close') + '</button></div>' + h + '</section>';
        }
      }
      return '<section class="dl-panel">' + h + '</section>';
    }
    if (S.help && S.lesson == null) h = '<p class="dl-hint"><b>' + tr('petunjuk', 'hint') + ':</b> ' + hintText() + '</p>';
    else if (S.lesson == null) h = '<p class="dl-sub">' + tr('Ketuk kartu untuk melihat detail dan pilihan aksinya.', 'Tap a card to see its details and actions.') + '</p>';
    return h ? '<section class="dl-panel">' + h + '</section>' : '';
  }
  function coachHTML() {
    if (S.lesson == null) return '';
    var ls = LESSONS[S.lesson], st = curStep();
    if (!st) return '';
    var n = ls.steps.length;
    var foot = st.next ? '<button type="button" class="dl-primary" data-act="next">' + (st.fin ? tr('selesai', 'finish') : tr('lanjut', 'next') + ' →') + '</button>' :
      (st.opp ? '<span class="dl-wait">' + tr('lawan sedang jalan…', 'opponent is playing…') + '</span>' : '<span class="dl-wait">' + tr('lakukan langkah di atas', 'do the step above') + '</span>');
    return '<section class="dl-coach" aria-live="polite"><p class="dl-coach-h">' + tr('pelajaran ', 'lesson ') + (S.lesson + 1) + ' · ' + esc(L(ls.t)) + ' <span>' + (S.step + 1) + '/' + n + '</span></p>' +
      '<p class="dl-coach-t">' + L(st.say) + '</p><div class="dl-coach-f">' + foot + '<button type="button" class="dl-link" data-act="menu">' + tr('keluar', 'quit') + '</button></div></section>';
  }
  function overHTML() {
    if (!S.over) return '';
    var win = S.over.win === 0;
    var why = S.over.why === 'deck' ? tr('karena deck habis', 'because a deck ran out') : tr('karena LP habis', 'by bringing LP to 0');
    if (S.mode === 'lesson') return '';
    var on = online();
    var st = store.get(on ? 'ostats' : 'stats', { w: 0, l: 0 });
    return '<section class="dl-over ' + (win ? 'is-win' : 'is-lose') + '"><p class="dl-over-h">' + (win ? tr('Kamu menang!', 'You win!') : tr('Kamu kalah.', 'You lost.')) + '</p>' +
      '<p class="dl-sub">' + (win ? (on ? tr('Kamu mengalahkan lawan ', 'You beat your opponent ') : tr('Kamu mengalahkan AI ', 'You beat the AI ')) : (on ? tr('Lawan menang ', 'Your opponent won ') : tr('AI menang ', 'The AI won '))) + why + tr(' di giliran ', ' on turn ') + S.turn + '. ' + tr('Rekor kamu: ', 'Your record: ') + st.w + tr(' menang, ', ' wins, ') + st.l + tr(' kalah.', ' losses.') + (on ? tr(' (online)', ' (online)') : '') + '</p>' +
      '<div class="dl-btns"><button type="button" class="dl-primary" data-act="' + (on ? 'again' : 'duel') + '"' + (on && !(net && net.open) ? ' disabled' : '') + '>' + tr('main lagi', 'play again') + '</button><button type="button" data-act="menu">menu</button></div></section>';
  }
  function logHTML() {
    var items = S.log.slice(0, S.showLog ? 80 : 6).map(function (l) { return '<li class="' + (l.p === 1 ? 'op' : l.p === 0 ? 'me' : '') + '">' + esc(l.t) + '</li>'; }).join('');
    return '<section class="dl-log"><h3 class="dl-ph">log <button type="button" class="dl-link" data-act="log">' + (S.showLog ? tr('ringkas', 'less') : tr('semua', 'all')) + '</button></h3><ul>' + items + '</ul></section>';
  }
  function topHTML() {
    var lesson = S.lesson != null;
    return '<div class="dl-top"><button type="button" class="dl-link" data-act="menu">← menu</button>' +
      (lesson ? '' : '<label class="dl-toggle"><input type="checkbox" data-act="help"' + (S.help ? ' checked' : '') + '> ' + tr('bantuan', 'help') + '</label>' + (online() ? '<span class="dl-net' + (net && net.open ? ' is-on' : '') + '">' + (net && net.open ? tr('online', 'online') : tr('terputus', 'offline')) + '</span>' : '<label class="dl-toggle"><input type="checkbox" data-act="fast"' + (fast ? ' checked' : '') + '> ' + tr('AI cepat', 'fast AI') + '</label>')) +
      '<button type="button" class="dl-link" data-act="rules">' + tr('aturan', 'rules') + '</button></div>';
  }
  function renderGame() {
    var handScroll = root.querySelector('.dl-hand');
    var sx = handScroll ? handScroll.scrollLeft : 0;
    root.innerHTML = topHTML() + coachHTML() + netLostHTML() + overHTML() +
      '<div class="dl-board' + (S.busy ? ' is-busy' : '') + (S.over ? '' : (S.cur ? ' turn-op' : ' turn-me')) + '">' + sideHTML(1) + rowHTML(1, 's') + rowHTML(1, 'm') + phaseHTML() + rowHTML(0, 'm') + rowHTML(0, 's') + sideHTML(0) + '</div>' +
      handHTML() + panelHTML() + logHTML();
    var hs = root.querySelector('.dl-hand');
    if (hs) hs.scrollLeft = sx;
    var st = curStep();
    if (st && st.hl) {
      try { root.querySelectorAll(st.hl).forEach(function (el) { el.classList.add('is-coach'); }); } catch (e) { /* bad selector */ }
    }
    playFx();
  }
  // Online: when your turn starts while this tab is in the background, the
  // tab title blinks until you come back.
  var titleT = null;
  function titleBlink() {
    if (titleT) return;
    var base = document.title, on = false;
    titleT = setInterval(function () {
      if (!document.hidden) { clearInterval(titleT); titleT = null; document.title = base; return; }
      on = !on;
      document.title = on ? '● ' + tr('Giliranmu!', 'Your turn!') : base;
    }, 900);
  }
  // Popups live outside #dl so a re-render of the board doesn't wipe them.
  function popHost() {
    var h = document.querySelector('.dl-pop');
    if (!h) { h = document.createElement('div'); h.className = 'dl dl-pop'; document.body.appendChild(h); }
    return h;
  }
  function showReveal(f) {
    var d = C[f.id], host = popHost(), box = host.querySelector('.dl-reveals');
    if (!box) { box = document.createElement('div'); box.className = 'dl-reveals'; host.appendChild(box); }
    while (box.children.length >= 2) box.firstChild.remove();
    var el = document.createElement('div');
    el.className = 'dl-reveal k-' + d.k;
    el.setAttribute('role', 'alert');
    var who2 = online() ? tr('Lawan', 'Your opponent') : 'AI';
    el.innerHTML = '<p class="dl-reveal-h">' + (d.k === 'jebakan' ? tr(who2 + ' membuka jebakan!', who2 + ' sprang a trap!') : tr(who2 + ' mengaktifkan skrip', who2 + ' activated a script')) + '</p>' +
      '<div class="dl-info"><div class="dl-big k-' + d.k + '">' + cardFace(f.id) + '</div><div class="dl-txt"><h3>' + esc(name(f.id)) + '</h3><p class="dl-eff">' + esc(L(d.d)) + '</p>' +
      (f.res && f.res.length ? '<ul class="dl-reveal-res">' + f.res.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '') + '</div></div>' +
      '<button type="button" class="dl-reveal-x" data-x aria-label="' + esc(tr('tutup', 'close')) + '">✕</button>';
    box.appendChild(el);
    var close = function () { el.classList.add('is-out'); setTimeout(function () { el.remove(); }, 250); };
    el.querySelector('[data-x]').addEventListener('click', close);
    setTimeout(close, 6000);
  }
  function playFx() {
    var list = S.fx; S.fx = [];
    list.forEach(function (f) { if (f.k === 'cast' && f.p === 1) showReveal(f); });
    if (reduceMotion) return;
    list.forEach(function (f) {
      var el;
      if (f.k === 'dmg') {
        el = root.querySelector('.dl-lp[data-p="' + f.p + '"]');
        if (!el) return;
        var s = document.createElement('span');
        s.className = 'dl-dmg' + (f.n > 0 ? ' is-up' : '');
        s.textContent = (f.n > 0 ? '+' : '') + f.n;
        el.appendChild(s);
        el.classList.add('is-shake');
      } else if (f.k === 'banner' || (f.k === 'cast' && f.p !== 1)) {
        var board = root.querySelector('.dl-board');
        if (!board) return;
        var b = document.createElement('div');
        if (f.k === 'banner') {
          // Turn banner: fixed to the middle of the screen (the board can be
          // taller than the screen on phones), with a sweep and the turn number.
          var old = document.querySelector('.dl-banner.is-turnb');
          if (old) old.remove();
          b.className = 'dl-banner is-turnb ' + (f.p ? 'op' : 'me');
          var e = S.ev && S.ev !== 'calm' ? EVENTS[S.ev] : null;
          b.innerHTML = '<em>' + tr('giliran ', 'turn ') + S.turn + '</em><b>' + (f.p ? (online() ? tr('giliran lawan', 'opponent\'s turn') : tr('giliran AI', 'AI\'s turn')) : tr('giliranmu!', 'your turn!')) + '</b>' + (e ? '<span>⚡ ' + esc(L(e.n)) + '</span><small>' + esc(L(e.d)) + '</small>' : '');
          board.classList.remove('fx-turn'); void board.offsetWidth; board.classList.add('fx-turn');
          if (!f.p) {
            if (navigator.vibrate && S.mode === 'online') { try { navigator.vibrate(60); } catch (er) { /* not allowed */ } }
            if (document.hidden && S.mode === 'online') titleBlink();
          }
        } else {
          b.className = 'dl-banner is-cast k-' + C[f.id].k;
          b.innerHTML = '<span>' + svg(f.id) + esc(name(f.id)) + '</span>';
        }
        (f.k === 'banner' ? popHost() : board).appendChild(b);
        setTimeout(function () { b.remove(); }, f.k === 'banner' ? (S && S.ev && S.ev !== 'calm' ? 2600 : 1800) : 1500);
      } else if (f.k === 'boom') {
        var z = root.querySelectorAll('.dl-row-m.' + (f.p ? 'op' : 'me') + ' .dl-zone')[f.i];
        if (z) { z.classList.remove('fx-boom'); void z.offsetWidth; z.classList.add('fx-boom'); }
      } else if (f.uid) {
        el = root.querySelector('[data-uid="' + f.uid + '"]');
        if (!el) return;
        el.classList.add('fx-' + f.k);
        if (f.k === 'atk') el.classList.add(el.closest('.op') ? 'fx-lunge-down' : 'fx-lunge-up');
      }
    });
  }

  function menuHTML() {
    var done = store.get('lessons', []), st = store.get('stats', { w: 0, l: 0 }), ost = store.get('ostats', { w: 0, l: 0 });
    var ls = LESSONS.map(function (l, i) {
      var ok = done.indexOf(i) >= 0;
      return '<li><button type="button" data-act="lesson" data-i="' + i + '" class="dl-lesson' + (ok ? ' is-done' : '') + '"><span class="dl-ln">' + (ok ? '✓' : (i + 1)) + '</span><span><b>' + esc(L(l.t)) + '</b><small>' + esc(L(l.sum)) + '</small></span></button></li>';
    }).join('');
    var showcase = ['kernel', 'rollback', 'honeypot'].map(function (id) { return '<div class="dl-card k-' + C[id].k + ' is-show">' + cardFace(id) + '</div>'; }).join('');
    return '<section class="dl-hero"><div class="dl-fan">' + showcase + '</div><div><p class="dl-hero-t">Stack Duel</p><p class="dl-sub">' +
      tr('Game kartu duel 1 lawan 1 melawan AI atau teman secara online. Panggil unit, pakai skrip, pasang jebakan, dan habisi 8000 LP lawan. Aturannya mirip TCG pada umumnya, jadi cocok buat belajar sebelum main TCG beneran.', 'A one-on-one card duel against an AI or a friend online. Summon units, cast scripts, set traps, and wipe out your opponent\'s 8000 LP. The rules follow typical TCG conventions, so it\'s a good way to learn before playing a real TCG.') +
      '</p></div></section>' +
      '<section class="dl-menu"><h2 class="dl-ph">1 · ' + tr('belajar dulu', 'learn first') + ' <span>' + done.length + '/' + LESSONS.length + '</span></h2><ol class="dl-lessons">' + ls + '</ol>' +
      '<h2 class="dl-ph">2 · ' + tr('duel lawan AI', 'duel the AI') + ' <span>' + st.w + 'W ' + st.l + 'L</span></h2>' +
      '<p class="dl-sub">' + tr('Deck ' + DECK.length + ' kartu diacak, lempar koin siapa jalan duluan. Tiap giliran ada kejadian server acak yang mengubah aturan, jadi siapkan strategi. Mode bantuan memberi petunjuk apa yang bisa kamu lakukan tiap fase.', 'Both ' + DECK.length + '-card decks are shuffled and a coin toss decides who goes first. Every turn brings a random server event that bends the rules, so stay sharp. Help mode tells you what you can do in each phase.') + '</p>' +
      '<button type="button" class="dl-primary dl-wide" data-act="duel">' + tr('mulai duel', 'start duel') + '</button>' +
      '<h2 class="dl-ph">3 · ' + tr('duel online', 'online duel') + ' <span>' + ost.w + 'W ' + ost.l + 'L</span></h2>' +
      '<p class="dl-sub">' + tr('Lawan teman di perangkat lain. Buat room, kirim link atau kodenya, dan duel tersambung langsung antar-browser. Tanpa akun, tanpa install.', 'Play a friend on another device. Create a room, send them the link or code, and the duel runs directly between your browsers. No account, nothing to install.') + '</p>' +
      '<div class="dl-btns"><button type="button" class="dl-primary" data-act="host">' + tr('buat room', 'create room') + '</button></div>' +
      '<form class="dl-join"><input name="code" type="text" maxlength="5" placeholder="' + tr('KODE', 'CODE') + '" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="' + esc(tr('kode room', 'room code')) + '"><button type="submit">' + tr('gabung', 'join') + '</button></form>' +
      '<h2 class="dl-ph">4 · ' + tr('contekan', 'reference') + '</h2><div class="dl-btns"><button type="button" data-act="rules">' + tr('aturan singkat', 'quick rules') + '</button><button type="button" data-act="compare">' + tr('vs Yu-Gi-Oh! asli', 'vs real Yu-Gi-Oh!') + '</button><button type="button" data-act="cards">' + tr('semua kartu', 'all cards') + ' (' + Object.keys(C).length + ')</button></div></section>';
  }
  function rulesHTML() {
    var sec = [
      [tr('Tujuan', 'Goal'), tr('Bikin LP lawan jadi 0. Kamu juga menang kalau lawan harus draw tapi deck-nya sudah habis.', 'Bring your opponent\'s LP to 0. You also win if your opponent has to draw from an empty deck.')],
      [tr('Persiapan', 'Setup'), tr('Tiap pemain: 8000 LP, deck ' + DECK.length + ' kartu diacak, ambil 5 kartu. Lempar koin untuk siapa yang jalan duluan.', 'Each player: 8000 LP, a shuffled ' + DECK.length + '-card deck, and 5 cards in hand. A coin toss decides who goes first.')],
      [tr('Fase tiap giliran', 'Phases of a turn'), tr('<b>Draw</b>: ambil 1 kartu (pemain pertama skip di giliran 1). <b>Main 1</b>: summon, aktifkan skrip, set kartu, ubah posisi. <b>Battle</b>: unit posisi serang menyerang (tidak boleh di giliran 1). <b>Main 2</b>: sama dengan Main 1. <b>End</b>: kalau kartu di tangan lebih dari 6, buang sampai 6.', '<b>Draw</b>: take 1 card (the first player skips this on turn 1). <b>Main 1</b>: summon, activate scripts, set cards, change positions. <b>Battle</b>: attack-position units attack (not allowed on turn 1). <b>Main 2</b>: same as Main 1. <b>End</b>: if you hold more than 6 cards, discard down to 6.')],
      [tr('Memanggil unit', 'Summoning units'), tr('1 kali <b>Normal Summon</b> (atau Set) per giliran. Level 1–4 langsung; level 5–6 butuh 1 tumbal; level 7+ butuh 2 tumbal. <b>Set</b> = taruh tertutup di posisi bertahan. <b>Special Summon</b> (misal dari Restore Backup) tidak memakai jatah Normal Summon.', 'One <b>Normal Summon</b> (or Set) per turn. Level 1–4 needs nothing; level 5–6 needs 1 tribute; level 7+ needs 2. <b>Set</b> = place face-down in defense position. A <b>Special Summon</b> (e.g. from Restore Backup) doesn\'t use up your Normal Summon.')],
      [tr('Posisi', 'Positions'), tr('Posisi serang (tegak) memakai ATK; posisi bertahan (miring) memakai DEF. Ubah posisi sekali per giliran di Main Phase, kecuali unit yang baru dipanggil giliran itu atau yang sudah menyerang. Unit tertutup bisa dibuka ke posisi serang (Flip Summon).', 'Attack position (upright) uses ATK; defense position (sideways) uses DEF. Change position once per turn in a Main Phase, except for units summoned that turn or that already attacked. A face-down unit can be flipped into attack position (Flip Summon).')],
      [tr('Menghitung battle', 'Working out a battle'), tr('<b>ATK lawan ATK</b>: yang lebih kecil hancur, pemiliknya kena selisih. Sama besar: dua-duanya hancur, tidak ada damage.<br><b>ATK lawan DEF</b>: ATK lebih besar, unit bertahan hancur tanpa damage. ATK lebih kecil, penyerang kena selisih. Sama: tidak terjadi apa-apa.<br><b>Serang langsung</b>: hanya jika lawan tidak punya unit; seluruh ATK jadi damage.', '<b>ATK vs ATK</b>: the lower one is destroyed and its owner takes the difference. Equal: both are destroyed, no damage.<br><b>ATK vs DEF</b>: higher ATK destroys the defender with no damage. Lower ATK: the attacker takes the difference. Equal: nothing happens.<br><b>Direct attack</b>: only when your opponent has no units; the full ATK becomes damage.')],
      [tr('Efek unit', 'Unit effects'), tr('Unit bertanda ✦ punya efek: ada yang jalan saat di-summon (termasuk Flip Summon), saat hancur, saat menang battle, tembus DEF, atau bisa menyerang 2 kali. Ketuk kartunya untuk membaca efeknya. Unit tanpa ✦ adalah unit normal.', 'Units marked ✦ have effects: some trigger when summoned (Flip Summon included), when destroyed, when they win a battle, pierce through DEF, or can attack twice. Tap a card to read its effect. Units without ✦ are normal units.')],
      [tr('Kejadian server', 'Server events'), tr('Di duel lawan AI dan duel online, mulai giliran 2 setiap giliran dibuka dengan 1 kejadian acak yang berlaku untuk giliran itu saja: ' + Object.keys(EVENTS).map(function (k) { return '<b>' + L(EVENTS[k].n) + '</b> (' + L(EVENTS[k].d).replace(/\.$/, '').toLowerCase() + ')'; }).join(', ') + '. Ketuk label ⚡ di tengah papan untuk melihat kejadian yang sedang aktif.', 'In duels against the AI or online, from turn 2 every turn opens with 1 random event that lasts for that turn only: ' + Object.keys(EVENTS).map(function (k) { return '<b>' + L(EVENTS[k].n) + '</b> (' + L(EVENTS[k].d).replace(/\.$/, '').toLowerCase() + ')'; }).join(', ') + '. Tap the ⚡ label in the middle of the board to see the current one.')],
      [tr('Skrip dan jebakan', 'Scripts and traps'), tr('Skrip diaktifkan dari tangan (atau setelah di-set) di Main Phase giliranmu. Jebakan harus di-set dulu, dan baru bisa aktif mulai giliran lawan, saat unit lawan menyerang. Kartu yang sudah dipakai masuk Graveyard.', 'Scripts are activated from your hand (or after being set) in your own Main Phase. Traps must be set first, and can only go off from your opponent\'s turn onward, when one of their units attacks. Used cards go to the Graveyard.')]
    ];
    return '<div class="dl-top"><button type="button" class="dl-link" data-act="' + (S && view === 'rules' && S.backTo ? 'back' : 'menu') + '">← ' + (S && S.backTo ? tr('kembali ke duel', 'back to the duel') : 'menu') + '</button></div><section class="dl-rules"><h2 class="dl-ph">' + tr('aturan singkat', 'quick rules') + '</h2>' +
      sec.map(function (s) { return '<h3>' + s[0] + '</h3><p>' + s[1] + '</p>'; }).join('') + compareHTML() + '</section>';
  }
  // Side-by-side terms with the real Yu-Gi-Oh! TCG, so what's learned here
  // carries over. Only rule terms are named; no cards, art, or logos.
  var RULEBOOK = 'https://www.yugioh-card.com/eu/play/tcg-rulebook/';
  var COMPARE = [
    [['Unit', 'Unit'], 'Monster Card', ['Sama: bertarung di field, punya Level, ATK, DEF.', 'Same: fights on the field, has Level, ATK, DEF.']],
    [['Skrip', 'Script'], 'Spell Card', ['Di sini cuma ada jenis "Normal". Yu-Gi-Oh! juga punya Quick-Play, Continuous, Equip, Field, dan Ritual Spell.', 'Only the "Normal" kind here. Yu-Gi-Oh! also has Quick-Play, Continuous, Equip, Field, and Ritual Spells.']],
    [['Jebakan', 'Trap'], 'Trap Card', ['Di sini jebakan cuma aktif saat diserang. Di Yu-Gi-Oh! pemicunya macam-macam, dan ada Continuous serta Counter Trap.', 'Here traps only trigger on an attack. In Yu-Gi-Oh! they have many triggers, plus Continuous and Counter Traps.']],
    [['LP 8000', 'LP 8000'], 'Life Points (LP) 8000', ['Sama.', 'Same.']],
    [['Deck ' + DECK.length + ' kartu', DECK.length + '-card deck'], 'Main Deck 40–60 + Extra Deck 0–15', ['Ukurannya masih dalam rentang Main Deck asli. Extra Deck (Fusion, Synchro, Xyz, Link) belum ada.', 'Within the real Main Deck range. No Extra Deck (Fusion, Synchro, Xyz, Link) yet.']],
    [['Fase giliran', 'Turn phases'], 'Draw, Standby, Main 1, Battle, Main 2, End', ['Standby Phase dilewati karena belum ada kartu yang memakainya.', 'The Standby Phase is skipped because no card uses it yet.']],
    [['Normal Summon / Set', 'Normal Summon / Set'], 'Normal Summon / Set', ['Sama: 1 kali per giliran.', 'Same: once per turn.']],
    [['Tumbal', 'Tribute'], 'Tribute Summon', ['Sama: Level 5–6 butuh 1, Level 7+ butuh 2.', 'Same: Level 5–6 needs 1, Level 7+ needs 2.']],
    [['Buka (Flip Summon)', 'Flip Summon'], 'Flip Summon', ['Sama.', 'Same.']],
    [['Special Summon', 'Special Summon'], 'Special Summon', ['Sama idenya: memanggil lewat efek kartu tanpa memakai jatah Normal Summon.', 'Same idea: summoning through a card effect without using your Normal Summon.']],
    [['Posisi serang / bertahan', 'Attack / defense position'], 'Attack Position / Defense Position', ['Sama, termasuk hitungan damage-nya.', 'Same, including how damage is worked out.']],
    [['Serang langsung', 'Direct attack'], 'Direct Attack', ['Sama.', 'Same.']],
    [['Graveyard (GY)', 'Graveyard (GY)'], 'Graveyard (GY)', ['Sama. Yu-Gi-Oh! juga punya zona banished.', 'Same. Yu-Gi-Oh! also has a banished zone.']],
    [['Batas tangan 6', 'Hand limit 6'], 'Hand size limit 6', ['Sama.', 'Same.']],
    [['Unit efek', 'Effect unit'], 'Effect Monster', ['Sama idenya: unit dengan kemampuan khusus (✦). Efek di sini lebih sederhana dan selalu jalan otomatis.', 'Same idea: a unit with a special ability (✦). Effects here are simpler and always resolve automatically.']],
    [['Kejadian server', 'Server events'], ['(tidak ada)', '(none)'], ['Aturan khas Stack Duel supaya tiap giliran beda. Mirip Field Spell yang cuma aktif 1 giliran, tapi muncul acak sendiri.', 'A Stack Duel-only rule so every turn feels different. A bit like a Field Spell that lasts one turn, except it shows up at random.']],
    [['(belum ada)', '(not in this game)'], 'Chain, Spell Speed', ['Ini yang bikin Yu-Gi-Oh! asli lebih rumit. Kuasai dasarnya di sini dulu, lalu pelajari bagian ini dari rulebook resmi.', 'This is what makes real Yu-Gi-Oh! more involved. Get the basics down here first, then learn these from the official rulebook.']]
  ];
  function compareHTML() {
    return '<h3 id="dl-banding">' + tr('Perbandingan dengan Yu-Gi-Oh! asli', 'Compared with the real Yu-Gi-Oh!') + '</h3>' +
      '<p>' + tr('Stack Duel memakai aturan dasar yang mirip Yu-Gi-Oh! TCG, tapi kartu, nama, dan gambarnya buatan sendiri. Ini padanan istilahnya, supaya yang kamu pelajari di sini langsung kepakai di meja duel beneran:', 'Stack Duel uses core rules similar to the Yu-Gi-Oh! TCG, but its cards, names, and art are all original. Here\'s how the terms line up, so what you learn here carries straight over to a real duel:') + '</p>' +
      '<div class="dl-table"><table><thead><tr><th>Stack Duel</th><th>Yu-Gi-Oh! TCG</th><th>' + tr('catatan', 'notes') + '</th></tr></thead><tbody>' +
      COMPARE.map(function (r) { return '<tr><td>' + esc(L(r[0])) + '</td><td>' + esc(L(r[1])) + '</td><td>' + esc(L(r[2])) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<p>' + tr('Mau lanjut ke aturan lengkapnya? Baca ', 'Ready for the full rules? Read the ') + '<a href="' + RULEBOOK + '" target="_blank" rel="noopener">' + tr('rulebook resmi Yu-Gi-Oh! TCG', 'official Yu-Gi-Oh! TCG rulebook') + '</a>' + tr(' di situs Konami.', ' on Konami\'s site.') + '</p>' +
      '<p class="dl-sub">' + tr('Stack Duel adalah game fan-made yang tidak berafiliasi dengan, atau didukung oleh, Konami. Yu-Gi-Oh! adalah merek dagang milik pemiliknya.', 'Stack Duel is a fan-made game, not affiliated with or endorsed by Konami. Yu-Gi-Oh! is a trademark of its respective owner.') + '</p>';
  }
  function cardsHTML() {
    var groups = ['unit', 'skrip', 'jebakan'].map(function (k) {
      var ids = Object.keys(C).filter(function (id) { return C[id].k === k; });
      return '<h3 class="dl-ph">' + L(KIND[k]) + ' <span>(' + KIND_ALT[k] + ', ' + ids.length + ')</span></h3><div class="dl-gallery">' +
        ids.map(function (id) { var n = DECK.filter(function (x) { return x === id; }).length; return '<div class="dl-gi"><div class="dl-card k-' + k + ' is-show">' + cardFace(id) + '</div><p><b>' + esc(name(id)) + '</b> <span>×' + n + '</span><br>' + (C[id].k === 'unit' ? (C[id].e ? '<span class="dl-eff">✦ ' + esc(L(C[id].e)) + '</span><br>' : '') + '<i>' + esc(L(C[id].f)) + '</i>' : esc(L(C[id].d))) + '</p></div>'; }).join('') + '</div>';
    }).join('');
    return '<div class="dl-top"><button type="button" class="dl-link" data-act="menu">← menu</button></div><section class="dl-rules"><h2 class="dl-ph">' + tr('semua kartu', 'all cards') + '</h2><p class="dl-sub">' + tr('Isi deck ' + DECK.length + ' kartu yang dipakai kamu dan AI. Angka ×N adalah jumlah salinan di deck.', 'The ' + DECK.length + '-card deck that both you and the AI use. ×N is the number of copies in the deck.') + '</p>' + groups + '</section>';
  }
  function render() {
    root.classList.toggle('is-game', view === 'game');
    if (view === 'menu') root.innerHTML = menuHTML();
    else if (view === 'rules') root.innerHTML = rulesHTML();
    else if (view === 'cards') root.innerHTML = cardsHTML();
    else if (view === 'online') root.innerHTML = lobbyHTML();
    else renderGame();
  }
  function scrollTop() {
    var top = root.getBoundingClientRect().top + window.scrollY - 70;
    if (window.scrollY > top) window.scrollTo({ top: top, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  var toastT;
  function toast(msg) {
    var t = document.querySelector('.dl-toast');
    if (!t) { t = document.createElement('div'); t.className = 'dl-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove('is-on'); }, 2600);
  }

  // ---------- input ----------
  function after() { render(); progress(); }
  // Local moves that the opponent must replay in an online duel. Positions
  // are sent as indexes, since card uids differ between the two browsers.
  function summonNow(uid, set, tribs) {
    out({ a: 'summon', h: findUid(0, uid).i, set: set, tribs: tribs.map(function (u) { return findUid(0, u).i; }) });
    doSummon(0, uid, set, tribs);
  }
  function spellNow(uid, tg) {
    var f = findUid(0, uid);
    out({ a: 'spell', z: f.z, i: f.i, tg: tg || null });
    useSpell(0, uid, tg);
  }
  async function runAttack(i, ti) {
    out({ a: 'attack', ai: i, ti: ti });
    S.pend = null; S.sel = null; S.busy = true;
    await attack(0, i, ti);
    S.busy = false;
    if (S.battleOver && !S.over) setPhase('main2');
    after();
  }
  function tapCard(el) {
    var p = +el.dataset.p, z = el.dataset.z, i = +el.dataset.i, uid = +el.dataset.uid;
    var pd = S.pend;
    if (pd && pd.k === 'trib') {
      if (p !== 0 || z !== 'm') return;
      if (!gate({ a: 'trib' })) return;
      var k = pd.chosen.indexOf(uid);
      if (k >= 0) pd.chosen.splice(k, 1); else pd.chosen.push(uid);
      if (pd.chosen.length === pd.need) { S.pend = null; S.sel = null; summonNow(pd.uid, pd.set, pd.chosen); }
      return after();
    }
    if (pd && pd.k === 'target') {
      if (!validTarget(0, pd.fx, p, z, i)) return toast(tr('Itu bukan target yang valid.', 'That\'s not a valid target.'));
      var tgt = S.p[p][z === 'm' ? 'mz' : 'sz'][i];
      if (!gate({ a: 'target', id: pd.id, to: tgt.id })) return;
      S.pend = null; S.sel = null;
      spellNow(pd.uid, { p: p, z: z, i: i });
      return after();
    }
    if (pd && pd.k === 'aim') {
      if (p !== 1 || z !== 'm') return;
      var A = S.p[0].mz[pd.i], T = S.p[1].mz[i];
      if (!gate({ a: 'attack', id: A.id, to: T.face ? T.id : '?' })) return;
      return runAttack(pd.i, i);
    }
    if (pd && pd.k === 'discard') {
      if (p !== 0 || z !== 'h') return;
      out({ a: 'discard', i: i });
      var c = S.p[0].hand.splice(i, 1)[0];
      toGy(0, c);
      log(tr('Kamu membuang ' + name(c.id) + '.', 'You discard ' + name(c.id) + '.'), 0);
      var res = pd.res; S.pend = null; res();
      return;
    }
    if (pd) return;
    S.gyView = null; S.peek = null;
    S.sel = S.sel === uid ? null : uid;
    after();
  }
  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || !root.contains(el) || el.disabled) return;
    var act = el.dataset.act;
    if (act === 'help' || act === 'fast') return;
    if (act === 'evinfo') { if (S && S.ev) toast('⚡ ' + L(EVENTS[S.ev].n) + ': ' + L(EVENTS[S.ev].d)); return; }
    if (act === 'menu') { var ph = document.querySelector('.dl-pop'); if (ph) ph.innerHTML = ''; netClose(); view = 'menu'; S = null; render(); return scrollTop(); }
    if (act === 'host') { S = null; return hostRoom(0); }
    if (act === 'rejoin') { var rc = net && net.code; S = null; return joinRoom(rc); }
    if (act === 'copylink' || act === 'sharelink') {
      if (!net) return;
      var url = roomLink(net.code);
      if (act === 'sharelink' && navigator.share) { navigator.share({ title: 'Stack Duel', text: tr('Duel Stack Duel yuk! Kode room: ', 'Duel me in Stack Duel! Room code: ') + net.code, url: url }).catch(function () {}); return; }
      var inp = root.querySelector('.dl-link-in');
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { toast(tr('Link disalin.', 'Link copied.')); }, function () { if (inp) { inp.select(); try { document.execCommand('copy'); toast(tr('Link disalin.', 'Link copied.')); } catch (er) { /* select is enough */ } } });
      return;
    }
    if (act === 'again') {
      if (!net || !net.open) return;
      if (net.host) startNet(); else { send({ t: 'again' }); toast(tr('Meminta duel baru…', 'Asking for a new duel…')); }
      return;
    }
    if (act === 'lesson') return startLesson(+el.dataset.i);
    if (act === 'duel') return startDuel();
    if (act === 'rules') { if (S && view === 'game') S.backTo = true; view = 'rules'; render(); return scrollTop(); }
    if (act === 'back') { S.backTo = false; view = 'game'; render(); return; }
    if (act === 'compare') { view = 'rules'; render(); var bd = document.getElementById('dl-banding'); if (bd) bd.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' }); return; }
    if (act === 'cards') { view = 'cards'; render(); return scrollTop(); }
    if (!S) return;
    if (act === 'log') { S.showLog = !S.showLog; return render(); }
    if (act === 'next') {
      var st = curStep();
      if (st && st.fin) { finishLesson(); var nx = S.lesson + 1; if (nx < LESSONS.length) return startLesson(nx); view = 'menu'; S = null; render(); return scrollTop(); }
      return advance();
    }
    var pd = S.pend;
    if (act === 'trap' || act === 'notrap') {
      if (!pd || pd.k !== 'trap') return;
      var si = act === 'trap' ? +el.dataset.i : -1;
      if (!gate({ a: 'trap', id: si >= 0 ? S.p[0].sz[si].id : null })) return;
      S.pend = null; out({ a: 'trap', si: si }); pd.res(si);
      return;
    }
    if (act === 'gy') { S.sel = null; S.peek = null; S.gyView = S.gyView === +el.dataset.p ? null : +el.dataset.p; return render(); }
    if (act === 'peek') { S.peek = el.dataset.id; return render(); }
    if (act === 'close') { S.gyView = null; S.peek = null; return render(); }
    if (act === 'unsel') { S.sel = null; return render(); }
    if (act === 'cancel') { S.pend = null; return render(); }
    if (S.busy || S.over) return;
    if (act === 'card') return tapCard(el);
    if (act === 'gypick' && pd && pd.k === 'target') {
      var gi = +el.dataset.i;
      if (!gate({ a: 'target', id: pd.id, to: S.p[0].gy[gi].id })) return;
      S.pend = null; S.sel = null;
      spellNow(pd.uid, { p: 0, z: 'g', i: gi });
      return after();
    }
    if (pd) return;
    if (act === 'battle' || act === 'main2') {
      if (!gate({ a: act })) return;
      out({ a: 'phase', ph: act });
      setPhase(act);
      return after();
    }
    if (act === 'end') {
      if (!gate({ a: 'end' })) return;
      if (online()) out({ a: 'end', h: sig(0) });
      endTurn().then(after);
      return render();
    }
    var f = S.sel != null ? findUid(0, S.sel) : null;
    if (!f) return;
    var c = f.c;
    if (act === 'summon' || act === 'setm') {
      var set = act === 'setm';
      if (summonReason(0, c)) return;
      if (!gate({ a: 'summon', id: c.id, set: set })) return;
      var need = tribNeed(C[c.id].lv);
      if (need) { S.pend = { k: 'trib', uid: c.uid, need: need, chosen: [], set: set }; return render(); }
      S.sel = null;
      summonNow(c.uid, set, []);
      return after();
    }
    if (act === 'activate') {
      if (spellReason(0, c)) return;
      if (!gate({ a: 'activate', id: c.id })) return;
      var fx = C[c.id].fx;
      if (needsTarget(fx)) { S.pend = { k: 'target', fx: fx, uid: c.uid, id: c.id }; return render(); }
      S.sel = null;
      spellNow(c.uid);
      return after();
    }
    if (act === 'setst') {
      if (setReason(0)) return;
      if (!gate({ a: 'setst', id: c.id })) return;
      S.sel = null;
      out({ a: 'setst', h: f.i });
      doSetST(0, c.uid);
      return after();
    }
    if (act === 'pos') {
      if (posReason(0, f.i) || !gate({ a: 'pos', id: c.id })) return;
      out({ a: 'pos', i: f.i });
      doPos(0, f.i);
      return after();
    }
    if (act === 'aim') {
      if (atkReason(0, f.i) || !gate({ a: 'aim', id: c.id })) return;
      S.pend = { k: 'aim', i: f.i };
      return render();
    }
  });
  root.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act="direct"]');
    if (!el || !S || !S.pend || S.pend.k !== 'aim' || S.busy) return;
    var A = S.p[0].mz[S.pend.i];
    if (!gate({ a: 'attack', id: A.id, to: null })) return;
    runAttack(S.pend.i, -1);
  });
  root.addEventListener('change', function (e) {
    if (e.target.dataset.act === 'help' && S) { S.help = e.target.checked; store.set('help', S.help); render(); }
    if (e.target.dataset.act === 'fast') { fast = e.target.checked; store.set('fast', fast); }
  });

  root.addEventListener('submit', function (e) {
    var f = e.target.closest('.dl-join');
    if (!f) return;
    e.preventDefault();
    joinRoom(f.elements.code.value);
  });
  window.addEventListener('pagehide', function () { if (net && net.open) send({ t: 'bye' }); });

  // test hook (used by the automated check, harmless otherwise)
  window.StackDuel = {
    state: function () { return S; }, net: function () { return net; },
    // AI vs AI for the balance check: resolves with { win, turn, first, styles }.
    sim: function (styles) {
      return new Promise(function (res) {
        startDuel();
        S.sim = true; S.p[0].lp = START_LP;
        if (styles) S.ai = styles.slice();
        var first = S.cur, g = S;
        var iv = setInterval(function () { if (S !== g) { clearInterval(iv); return; } if (S.over || S.turn > 200) { clearInterval(iv); res({ win: S.over ? S.over.win : -1, why: S.over && S.over.why, turn: S.turn, first: first, styles: S.ai }); } }, 5);
        if (first === 0) aiTurn(0);
      });
    }
  };

  var hashRoom = /[#&]room=([A-Za-z0-9]{5})/.exec(location.hash);
  if (hashRoom) {
    history.replaceState(null, '', location.pathname + location.search);
    joinRoom(hashRoom[1]);
  } else render();
})();
