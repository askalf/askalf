// Built-in tamper rules: events that switch off, clear or reconfigure the telemetry itself.
// Each lists the field shapes the common shippers produce (Winlogbeat and Elastic Agent,
// raw EVTX JSON, CloudTrail, GCP audit logs, Azure activity logs, auditd). Matching is
// case-insensitive. Turn the pack off with "builtinTamper": false, or add your own under "tamper".

const winEvent = (id, extra = {}) => [
  { 'raw.winlog.event_id': id, ...prefix('raw.winlog', extra) },
  { 'raw.event.code': id, ...prefix('raw.winlog', extra) },
  { 'raw.EventID': id, ...prefix('raw', extra) },
  { 'raw.System.EventID': id, ...prefix('raw.System', extra) },
];
const prefix = (p, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}.${k}`, v]));

const SYSMON = 'Microsoft-Windows-Sysmon/Operational';

export const BUILTIN_TAMPER = [
  {
    id: 'win-security-log-cleared',
    title: 'Windows Security event log cleared',
    severity: 'critical',
    any: winEvent(1102),
  },
  {
    id: 'win-event-log-cleared',
    title: 'Windows event log cleared',
    severity: 'high',
    any: winEvent(104, { channel: 'System' }),
  },
  {
    id: 'win-audit-policy-changed',
    title: 'Windows audit policy changed',
    severity: 'high',
    any: winEvent(4719),
  },
  {
    id: 'sysmon-state-changed',
    title: 'Sysmon service state changed',
    severity: 'high',
    any: winEvent(4, { channel: SYSMON }),
  },
  {
    id: 'sysmon-config-changed',
    title: 'Sysmon configuration changed',
    severity: 'high',
    any: winEvent(16, { channel: SYSMON }),
  },
  {
    id: 'aws-cloudtrail-stopped',
    title: 'CloudTrail logging stopped or trail deleted',
    severity: 'critical',
    where: { 'raw.eventSource': 'cloudtrail.amazonaws.com', 'raw.eventName': ['StopLogging', 'DeleteTrail'] },
  },
  {
    id: 'aws-cloudtrail-changed',
    title: 'CloudTrail trail or event selectors changed',
    severity: 'high',
    where: { 'raw.eventSource': 'cloudtrail.amazonaws.com', 'raw.eventName': ['UpdateTrail', 'PutEventSelectors'] },
  },
  {
    id: 'aws-guardduty-removed',
    title: 'GuardDuty detector deleted',
    severity: 'critical',
    where: { 'raw.eventSource': 'guardduty.amazonaws.com', 'raw.eventName': 'DeleteDetector' },
  },
  {
    id: 'aws-config-stopped',
    title: 'AWS Config recording stopped or removed',
    severity: 'high',
    where: {
      'raw.eventSource': 'config.amazonaws.com',
      'raw.eventName': ['StopConfigurationRecorder', 'DeleteConfigurationRecorder', 'DeleteDeliveryChannel'],
    },
  },
  {
    id: 'gcp-log-sink-changed',
    title: 'GCP log sink deleted or changed',
    severity: 'high',
    where: {
      'raw.protoPayload.methodName': [
        'google.logging.v2.ConfigServiceV2.DeleteSink',
        'google.logging.v2.ConfigServiceV2.UpdateSink',
      ],
    },
  },
  {
    id: 'azure-diagnostic-settings-deleted',
    title: 'Azure diagnostic settings deleted',
    severity: 'high',
    any: [
      { 'raw.operationName.value': 'MICROSOFT.INSIGHTS/DIAGNOSTICSETTINGS/DELETE' },
      { 'raw.OperationNameValue': 'MICROSOFT.INSIGHTS/DIAGNOSTICSETTINGS/DELETE' },
    ],
  },
  {
    id: 'linux-auditd-stopped',
    title: 'auditd stopped',
    severity: 'high',
    any: [{ 'raw.type': 'DAEMON_END' }, { 'raw.auditd.message_type': 'daemon_end' }],
  },
  {
    id: 'linux-audit-rules-changed',
    title: 'Audit rules changed',
    severity: 'medium',
    any: [{ 'raw.type': 'CONFIG_CHANGE' }, { 'raw.auditd.message_type': 'config_change' }],
  },
  {
    id: 'sensor-stopped',
    title: 'Security sensor stopped or uninstalled',
    severity: 'high',
    type: ['sensor.stopped', 'sensor.uninstalled', 'agent.stopped', 'agent.uninstalled'],
  },
];
