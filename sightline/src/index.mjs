export { analyze, VERSION } from './analyze.mjs';
export { resolveConfig, readConfig, loadEvents, eventsFrom, loadInventory, normalize, normHost, parseTime } from './config.mjs';
export { renderText } from './report/text.mjs';
export { renderHtml } from './report/html.mjs';
export { BUILTIN_TAMPER } from './rules.mjs';
export { SEVERITY } from './finding.mjs';

import { readConfig, loadEvents, loadInventory } from './config.mjs';
import { analyze } from './analyze.mjs';

// Reads a config file and everything it names, and returns the report.
export async function analyzeFile(path) {
  const { cfg, baseDir } = readConfig(path);
  const { events, stats } = await loadEvents(cfg, baseDir);
  return analyze(events, cfg, { inventory: loadInventory(cfg, baseDir), loadStats: stats });
}
