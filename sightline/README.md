# sightline

Can you trust your security telemetry? Every detection, investigation and audit assumes the logs are complete, on time and untouched. sightline checks that assumption. It reads what your sources actually sent and reports where they went silent, stopped agreeing with each other, lost events in transit, arrived late, ran on the wrong clock, or were switched off.

Zero dependencies, Node 20+. Read-only: it reads JSON Lines exports and writes a report.

```
node bin/sightline.mjs demo        # a synthetic day with known faults, analyzed
node bin/sightline.mjs analyze sightline.json --html report.html --fail-on high
```

## What a report looks like

The demo is a day of telemetry from 24 hosts in four sources (EDR, firewall, identity provider, Windows Security log), each in its own shape, with eight faults injected. The top of the text report:

```
  Trust score  42/100
  Coverage     60 of 62 expected host/source pairs report (96.8%)
  Telemetry    64,385 events from 23 hosts in 4 sources
  Findings     2 critical  6 high  5 medium  1 low  1 info, in 10 incidents

  I1 CRITICAL edr went silent on ws-005 for 2h30m while the host stayed active, after: Windows Security event log cleared
     ws-005  02:46 to 05:20
     F1   Windows Security event log cleared on ws-005
     F2   edr went silent on ws-005 for 2h30m while the host stayed active
     F3   100% of firewall events from ws-005 had no match in edr for 2h30m
     F9   edr agent on ws-005 restarted its sequence at 05:20
```

and the evidence behind F2, every line of which can be checked against the raw logs:

```
     - Expected about 72 edr events from ws-005 between 02:50 and 05:20 UTC (its usual level,
       following the ws group's activity), received 0 (p < 1e-12).
     - firewall saw ws-005 265 times in the same window (usual 31: 8 times its normal volume, so
       something on ws-005 was busy while edr was dark).
     - The agent came back at 05:20 UTC with its sequence restarted, so it was stopped, not just
       cut off (F9).
     - Preceded by: Windows Security event log cleared on ws-005 at 02:47 UTC (F1).
```

`--html` writes the same report as one self-contained page ([the demo's](docs/demo-report.html)) (no scripts, fonts or network requests, so it opens on an isolated analysis machine): the day as a timeline of incidents, each finding with its evidence and a chart of the window, and a hosts-by-sources matrix.

## What it checks

| Check | The question | How |
|---|---|---|
| Coverage | Does every host report to every source it should, and do we know every host that reports? | Inventory expectations against what each source saw. A host that was up (seen elsewhere) but absent from a source is a blind spot. |
| Silence | Did a source stop reporting for a host, a group of hosts, or everyone? | Each host's volume against its peer group's activity profile; groups and whole sources against the other sources' volume for the same hosts. The deciding question is whether the host stayed active on other sources. |
| Corroboration | Do sources that watch the same activity agree? | Rules you write: a connection the EDR saw should be in the firewall log, a sign-in the IdP granted should be a logon on the device. Pairs are matched one to one, on each host's aligned clock. |
| Sequence | Were events sent and never received? | Agents that number their events say exactly how many they sent. Gaps are loss in transit; a number that falls back is a restart. |
| Tamper | Did anything switch the evidence off? | Built-in rules for Windows log clears and audit policy changes, Sysmon, CloudTrail, GuardDuty, AWS Config, GCP sinks, Azure diagnostic settings, auditd, and sensor stop events. Add your own. |
| Timing | Did events arrive late, or carry a time later than they arrived? | Arrival delay per source over time; events stamped after arrival mean the source clock runs ahead. Matched pairs give steady clock offsets between sources. |
| Readability | Could every record be used? | Lines that are not JSON, or have no readable time or host. |

Findings that explain one another are linked (a log clear followed by a silence on the same host makes the silence critical; sequence gaps turn "went silent" into "lost in transit"; an agent restart says the sensor was stopped, not cut off) and grouped into incidents.

## How it decides

Security telemetry is bursty and heavy-tailed, so nothing assumes a bell curve.

- **Volume.** A host's expected volume per bucket is its own usual level (ignoring its own surges) shaped by its peers' activity profile: each peer's series divided by its mean, a trimmed mean across peers, smoothed over neighbouring buckets. One peer that surges or goes silent cannot move the others' expectation. Groups and whole sources follow the other sources' volume for the same hosts instead, so a quiet night is not an outage and a source that drops while the others hold is.
- **Windows.** Candidate windows are maximum-scoring runs of buckets below a fraction of expected (35% for a host, 15% for a group or source), found best first. A window is reported when its Poisson tail probability is below `alpha` (default 1e-7, strict because thousands of host, source and time windows are scanned).
- **Corroboration.** Match rates are tested against the typical host's rate with a binomial (Poisson-approximated) tail. A total break with a constant offset just beyond the match window is reported as a clock, not as loss.
- **Scores.** The trust score starts at 100 and each incident takes a share of what is left: 25% for critical, 12% high, 4% medium, 1% low, times its confidence. Counting incidents rather than findings means one event seen four ways costs once. Host and source scores take 40, 20, 8 or 2 points per finding that touches them.

## Validation

The demo scenario carries its ground truth, and `test/scenario.test.mjs` holds the analyzer to it: every injected fault found, and no finding at low severity or above that the truth does not explain. During development it was run over 50 random seeds of the faulted day (all 50 clean) and 50 seeds of the same day with no faults (no findings at all, score 100 every time). The faults:

| Injected | Found as |
|---|---|
| Security log cleared on a workstation, then its EDR killed for 2.5 hours while an intruder moved laterally | Critical incident: tamper, EDR silent while the host stayed active, firewall traffic the EDR never saw, agent restart |
| Firewall pipeline dropping 60% of an application segment's flows for 3 hours | One finding across all six hosts, measured at 60% |
| A crown-jewel database with no EDR | Coverage blind spot |
| A web server's EDR clock 95 seconds fast | Clock offset between EDR and firewall, and the EDR named as the clock that is off |
| 90% of a web server's EDR events lost in transit for 20 minutes (32 events) | Sequence gap; the firewall's view of the same window when it has enough flows to call |
| Windows log pipeline delayed 20 to 40 minutes for 90 minutes | Lag window |
| Identity provider connector down for 45 minutes | Source outage, with the other sources still reporting the same hosts |
| A NAS nobody inventoried | Unknown host |
| A workstation switched off for the night | Informational only, not an alert |
| Three truncated firewall lines | Unreadable records |

`npm test` runs the scenario on five seeds, the clean control on three, and unit tests for each check.

## Configure it

A config names the sources, how to read their fields, what each host is expected to send, and which sources should agree. The demo writes a complete one (`sightline-demo/sightline.json`).

```json
{
  "bucket": "5m",
  "inventory": "inventory.json",
  "sources": {
    "edr": {
      "path": "edr.jsonl",
      "map": { "ts": "timestamp", "host": "device.name", "type": "event", "seq": "seq", "ingest": "ingested_at" },
      "expectEveryHost": true
    },
    "firewall": { "path": "firewall.jsonl", "map": { "ts": "time", "host": "src_host", "ingest": "received" } }
  },
  "corroborate": [
    {
      "id": "edr-connections-in-firewall",
      "description": "Outbound connections the EDR saw should be in the firewall log",
      "from": { "source": "edr", "type": "net.connect", "where": { "raw.net.direction": "out" } },
      "to": { "source": "firewall" },
      "match": [["host", "host"], ["raw.net.dst_ip", "raw.dst.ip"], ["raw.net.dst_port", "raw.dst.port"]],
      "within": "2m"
    }
  ],
  "tamper": [{ "id": "edr-policy-off", "title": "EDR prevention policy disabled", "severity": "high", "where": { "raw.event": "policy.disabled" } }]
}
```

| Key | Meaning |
|---|---|
| `sources.<name>.path` | A JSON Lines file, or a list of them, relative to the config. |
| `sources.<name>.map` | Dotted paths into each record for `ts` and `host` (required), and `type`, `seq` (per-host sequence number) and `ingest` (arrival time). Times may be ISO 8601 or epoch seconds or milliseconds. |
| `sources.<name>.types` | Renames raw type values, e.g. `{ "4624": "logon" }`. |
| `sources.<name>.expectEveryHost` | Every host seen anywhere should appear here (an EDR, say). |
| `inventory` | A JSON array or JSON Lines file of `{ host, tier, group, expect: [sources] }`. `tier: "crown"` raises severity; `group` overrides the peer group, which otherwise is the host name without its trailing number. |
| `corroborate[]` | `from` and `to` select events by `source`, `type` and `where`; `match` pairs a path on each side (`host` is the normalized host, `raw.*` the record); `within` is the match window; `expect` an optional fleet-wide rate to hold. |
| `tamper[]` | Extra tamper rules: `where` or `any` (a list of `where`), `title`, `severity`. `"builtinTamper": false` drops the built-in pack. |
| `host` | `{ "keepDomain": true }` to compare full names; `{ "aliases": { "sqlprod": "db-01" } }` to join names that differ between sources. |
| `window`, `bucket`, `minGap`, `alpha`, `maxLag`, `futureTolerance`, `skewTolerance`, `linkWindow` | Analysis window (default: the data's span), bucket size (5m), shortest silence (10m), significance (1e-7), late-arrival limit (10m), how far ahead a stamp may be (30s), clock offset worth naming (30s), how close findings must be to join an incident (30m). |

`--fail-on high` exits 2 when any finding is high or worse, so a scheduled run can fail a pipeline. `--json` writes the full report for other tools. As a library, `import { analyze, analyzeFile } from './src/index.mjs'`.

## Limits

- It analyzes an exported window, not a live stream, and its baselines come from peers and other sources within that window, not from history. A sensor removed before the window starts shows as a coverage gap, not as a silence.
- Hosts are joined by normalized name and aliases. Sources that only carry IP addresses need a mapping first.
- Network corroboration needs fields both sides record; NAT and proxies between the sensors break it.
- A source that sends a host only a few events per bucket cannot support short-silence detection on volume alone. Sequence numbers, where the agent has them, can.
- The thresholds were calibrated on synthetic data. They need real-world telemetry to confirm them.
- Everything is held in memory: comfortable to a few million events.
