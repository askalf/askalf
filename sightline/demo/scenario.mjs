// A day of synthetic telemetry from a 24-host estate, four sources in four different shapes, with
// known faults injected. The ground truth it returns is what the tests hold the analyzer to.
//
//   edr       EDR agent: process and connection events, numbered per host, with arrival times
//   firewall  network flows, epoch-second timestamps
//   idp       identity provider sign-ins
//   winlog    Windows Security log, Winlogbeat shape

const S = 1e3;
const M = 6e4;
const H = 36e5;

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEMO_START = Date.parse('2026-12-04T00:00:00Z');

// clean: true gives the same estate with nothing wrong, the control every check must stay quiet on.
export function scenario({ seed = 7, start = DEMO_START, clean = false } = {}) {
  const rand = mulberry32(seed);
  const uni = (a, b) => a + (b - a) * rand();
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  const pois = (l) => {
    if (l <= 0) return 0;
    const L = Math.exp(-l);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rand();
    } while (p > L);
    return k - 1;
  };
  const iso = (t) => new Date(t).toISOString();
  const T = (h, m = 0) => start + h * H + m * M;
  const end = start + 24 * H;
  const BUCKET = 5 * M;

  const names = (p, n, w = 2) => Array.from({ length: n }, (_, i) => `${p}-${String(i + 1).padStart(w, '0')}`);
  const linux = [...names('web', 4), ...names('app', 6), ...names('db', 3)];
  const ws = names('ws', 8, 3);
  const hosts = [...linux, 'dc-01', ...ws];
  const roleOf = (h) => h.split('-')[0];
  const ip = new Map(hosts.map((h, i) => [h, `10.0.${['web', 'app', 'db', 'dc', 'ws'].indexOf(roleOf(h)) + 1}.${10 + i}`]));
  ip.set('nas-01', '10.0.9.20');

  const F = {
    kill: { host: 'ws-005', cleared: T(2, 47), from: T(2, 50), to: T(5, 20) },
    fwDrop: { hosts: names('app', 6), from: T(13), to: T(16), rate: 0.6 },
    noEdr: 'db-03',
    skew: { host: 'web-04', ms: 95 * S },
    loss: { host: 'web-02', from: T(9), to: T(9, 20), rate: 0.9 },
    lag: { from: T(18), to: T(19, 30) },
    idp: { from: T(21), to: T(21, 45) },
    off: { host: 'ws-008', from: T(22), to: end },
    unknown: 'nas-01',
  };
  if (clean) {
    const never = { from: 0, to: 0 };
    Object.assign(F, { kill: { ...F.kill, ...never }, fwDrop: { ...F.fwDrop, ...never }, noEdr: null, skew: { ...F.skew, ms: 0 }, loss: { ...F.loss, ...never }, lag: never, idp: never, off: { ...F.off, ...never }, unknown: null });
  }

  const external = ['52.94.236.248', '140.82.112.4', '104.16.132.229', '151.101.1.69'];
  const dest = (h) => {
    const r = roleOf(h);
    const opts = {
      web: [[pick(names('app', 6)), 8080], [pick(external), 443]],
      app: [[pick(names('db', 3)), 5432], [pick(external), 443], ['dc-01', 389]],
      db: [['dc-01', 389], [pick(external), 443]],
      dc: [[pick(external), 443], [pick(external), 53]],
      ws: [[pick(external), 443], ['dc-01', 445], ['dc-01', 88], [pick(names('app', 6)), 8080]],
    }[r];
    const [d, port] = pick(opts);
    return { dst_ip: ip.get(d) ?? d, dst_port: port };
  };
  const diurnal = (t, h) => {
    const hour = ((t - start) / H) % 24;
    if (roleOf(h) === 'ws') return hour >= 8 && hour < 18 ? 1 : 0.35;
    return 1 + 0.15 * Math.sin((2 * Math.PI * (hour - 6)) / 24);
  };
  const within = (t, w) => t >= w.from && t < w.to;

  const records = { edr: [], firewall: [], idp: [], winlog: [] };
  const seq = new Map(hosts.map((h) => [h, 0]));
  let restarted = false;

  const firewall = (host, t, d) => {
    if (F.fwDrop.hosts.includes(host) && within(t, F.fwDrop) && rand() < F.fwDrop.rate) return;
    if (rand() < 0.003) return; // ordinary loss
    const ts = t + uni(200, 3000);
    records.firewall.push({
      time: Math.round(ts) / 1000,
      src_host: host,
      src_ip: ip.get(host),
      dst: { ip: d.dst_ip, port: d.dst_port },
      proto: 'tcp',
      action: 'allow',
      received: Math.round(ts + uni(1, 20) * S) / 1000,
    });
  };
  const winlog = (host, t, id, extra = {}) => {
    const lag = within(t, F.lag) ? uni(20, 40) * M : uni(3, 60) * S;
    records.winlog.push({
      '@timestamp': iso(t),
      host: { name: host.toUpperCase() },
      winlog: { event_id: id, channel: 'Security', ...extra },
      event: { ingested: iso(t + lag) },
    });
  };

  for (let b0 = start; b0 < end; b0 += BUCKET) {
    for (const host of hosts) {
      if (host === F.off.host && within(b0, F.off)) continue;
      const d = diurnal(b0, host);
      const edr = [];
      for (let i = pois(6 * d); i--; ) edr.push({ t: b0 + rand() * BUCKET, type: 'process.start', extra: { process: { name: pick(['sshd', 'node', 'python3', 'chrome.exe', 'svchost.exe']) } } });
      for (let i = pois(2.5 * d); i--; ) {
        const t = b0 + rand() * BUCKET;
        const dst = dest(host);
        edr.push({ t, type: 'net.connect', extra: { net: { direction: 'out', ...dst } } });
        firewall(host, t, dst);
      }
      // What the intruder did while the sensor on ws-005 was down: only the firewall saw it.
      if (host === F.kill.host && within(b0, F.kill)) {
        for (let i = pois(8); i--; ) {
          const [target, port] = pick([['db-01', 5432], ['db-02', 5432], ['dc-01', 445], ['dc-01', 88], ['app-03', 22]]);
          firewall(host, b0 + rand() * BUCKET, { dst_ip: ip.get(target), dst_port: port });
        }
      }
      edr.sort((a, b) => a.t - b.t);
      for (const e of edr) {
        if (host === F.noEdr) break;
        if (host === F.kill.host && within(e.t, F.kill)) continue;
        if (host === F.kill.host && e.t >= F.kill.to && !restarted) {
          seq.set(host, 0);
          restarted = true;
        }
        const n = seq.get(host) + 1;
        seq.set(host, n);
        if (host === F.loss.host && within(e.t, F.loss) && rand() < F.loss.rate) continue;
        const stamp = e.t + (host === F.skew.host ? F.skew.ms : 0);
        records.edr.push({
          timestamp: iso(stamp),
          device: { name: `${host.toUpperCase()}.corp.example`, os: linux.includes(host) ? 'linux' : 'windows' },
          event: e.type,
          seq: n,
          ingested_at: iso(e.t + uni(2, 40) * S),
          ...e.extra,
        });
      }
      if (host === 'dc-01' || roleOf(host) === 'ws') {
        for (let i = pois(1.5 * d); i--; ) winlog(host, b0 + rand() * BUCKET, pick([4634, 4672, 4688]));
      }
      if (roleOf(host) === 'ws') {
        for (let i = pois(1.5 * d); i--; ) {
          const t = b0 + rand() * BUCKET;
          const user = `u${host.slice(-3)}`;
          if (!within(t, F.idp))
            records.idp.push({ published: iso(t), eventType: 'user.session.start', actor: { alternateId: `${user}@corp.example` }, client: { device: host }, outcome: { result: 'SUCCESS' } });
          if (rand() < 0.995) winlog(host, t + uni(1, 8) * S, 4624, { event_data: { TargetUserName: user } });
        }
      }
    }
    // A NAS nobody inventoried.
    if (F.unknown) for (let i = pois(2); i--; ) firewall(F.unknown, b0 + rand() * BUCKET, { dst_ip: pick(external), dst_port: 443 });
  }
  if (!clean) winlog(F.kill.host, F.kill.cleared, 1102, { provider_name: 'Microsoft-Windows-Eventlog' });
  records.winlog.sort((a, b) => a['@timestamp'].localeCompare(b['@timestamp']));
  records.firewall.sort((a, b) => a.time - b.time);
  // A forwarder that cut three lines short.
  if (!clean) for (const at of [1000, 20000, 40000]) records.firewall.splice(at, 0, '{"time": 1764836400.5, "src_host": "web-0');

  const inventory = hosts.map((h) => ({
    host: h,
    tier: ['db', 'dc'].includes(roleOf(h)) ? 'crown' : 'standard',
    expect: linux.includes(h) ? ['edr', 'firewall'] : h === 'dc-01' ? ['edr', 'firewall', 'winlog'] : ['edr', 'firewall', 'winlog', 'idp'],
  }));

  const w = (x) => ({ start: x.from, end: x.to });
  const truth = clean ? [] : [
    { kind: 'silence', hosts: [F.kill.host], sources: ['edr'], window: w(F.kill), severity: 'critical', note: 'sensor killed after the Security log was cleared' },
    { kind: 'tamper', hosts: [F.kill.host], sources: ['winlog'], at: F.kill.cleared },
    { kind: 'agent-restart', hosts: [F.kill.host], sources: ['edr'] },
    { kind: 'corroboration', hosts: [F.kill.host], sources: ['firewall', 'edr'], window: w(F.kill), note: 'the intruder traffic the EDR never saw' },
    { kind: 'corroboration', hosts: F.fwDrop.hosts, sources: ['edr', 'firewall'], window: w(F.fwDrop), note: 'firewall pipeline dropping the app segment' },
    { kind: 'coverage-missing', hosts: [F.noEdr], sources: ['edr'] },
    { kind: 'coverage-unknown', hosts: [F.unknown] },
    { kind: 'clock-skew', hosts: [F.skew.host], sources: ['edr', 'firewall'] },
    { kind: 'future-timestamp', hosts: [F.skew.host], sources: ['edr'] },
    { kind: 'seq-gap', hosts: [F.loss.host], sources: ['edr'], window: w(F.loss) },
    // 32 events on a quiet host: sequence numbers and the firewall must catch this; volume alone may not.
    { kind: 'silence', hosts: [F.loss.host], sources: ['edr'], window: w(F.loss), optional: true },
    // The firewall logs only about ten flows from web-02 in those 20 minutes: often too few to call.
    { kind: 'corroboration', hosts: [F.loss.host], sources: ['firewall', 'edr'], window: w(F.loss), optional: true },
    // The app segment's drop is 60% on average; a stretch of it can run deep enough to read as silence.
    { kind: 'group-silence', hosts: F.fwDrop.hosts, sources: ['firewall'], window: w(F.fwDrop), optional: true },
    { kind: 'lag', sources: ['winlog'], window: w(F.lag) },
    { kind: 'source-outage', sources: ['idp'], window: w(F.idp) },
    { kind: 'host-offline', hosts: [F.off.host], window: w(F.off) },
    { kind: 'unreadable', sources: ['firewall'] },
  ];

  return { records, inventory, truth, config: demoConfig(start), faults: F };
}

export function demoConfig(start = DEMO_START) {
  const flow = [['host', 'host'], ['raw.net.dst_ip', 'raw.dst.ip'], ['raw.net.dst_port', 'raw.dst.port']];
  return {
    bucket: '5m',
    window: { start: new Date(start).toISOString(), end: new Date(start + 24 * H).toISOString() },
    inventory: 'inventory.json',
    sources: {
      edr: { path: 'edr.jsonl', map: { ts: 'timestamp', host: 'device.name', type: 'event', seq: 'seq', ingest: 'ingested_at' }, expectEveryHost: true },
      firewall: { path: 'firewall.jsonl', map: { ts: 'time', host: 'src_host', type: 'action', ingest: 'received' } },
      idp: { path: 'idp.jsonl', map: { ts: 'published', host: 'client.device', type: 'eventType' } },
      winlog: { path: 'winlog.jsonl', map: { ts: '@timestamp', host: 'host.name', type: 'winlog.event_id', ingest: 'event.ingested' }, types: { 4624: 'logon' } },
    },
    corroborate: [
      {
        id: 'edr-connections-in-firewall',
        description: 'Outbound connections the EDR saw should be in the firewall log',
        from: { source: 'edr', type: 'net.connect', where: { 'raw.net.direction': 'out' } },
        to: { source: 'firewall' },
        match: flow,
        within: '2m',
        expect: 0.95,
      },
      {
        id: 'firewall-flows-in-edr',
        description: 'Flows the firewall logged from managed hosts should be in the EDR',
        from: { source: 'firewall' },
        to: { source: 'edr', type: 'net.connect' },
        match: flow.map(([a, b]) => [b, a]),
        within: '2m',
      },
      {
        id: 'idp-signins-on-device',
        description: 'Sign-ins the identity provider granted should be logons on the device',
        from: { source: 'idp', type: 'user.session.start', where: { 'raw.outcome.result': 'SUCCESS' } },
        to: { source: 'winlog', type: 'logon' },
        match: ['host'],
        within: '2m',
        expect: 0.95,
      },
    ],
  };
}
