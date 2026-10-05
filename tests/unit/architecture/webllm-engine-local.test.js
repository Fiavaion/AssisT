/**
 * Every WebLLM engine runs only model libraries shipped in the package (ADR 0010).
 *
 * An engine created without an explicit appConfig uses web-llm's prebuilt one, whose model
 * libraries (compiled WebGPU code) come from GitHub. So an engine may be created only in the
 * offscreen handler, and only with the appConfig it builds from the packaged libraries.
 */

const { callSites, sourceFiles } = require('./call-sites.js');

const HANDLER = 'pages/assist-offscreen/webllm-handler.js';
const ENGINE = /\b(?:Create(?:WebWorker|ServiceWorker)?MLCEngine|new\s+(?:WebWorker|ServiceWorker)?MLCEngine)\s*\(/;

const engines = callSites(ENGINE);

describe('WebLLM engines run only packaged model libraries', () => {
  it('the scan finds the offscreen handler’s engine, so the gate is not passing on nothing', () => {
    expect(engines.map(site => site.file)).toContain(HANDLER);
  });

  it('no engine is created anywhere but the offscreen handler', () => {
    expect(engines.filter(site => site.file !== HANDLER).map(site => site.file)).toEqual([]);
  });

  it('the handler’s engine is given the appConfig built from the packaged libraries', () => {
    const offenders = engines.filter(site => !/\bappConfig\s*:\s*localAppConfig\s*\(\s*\)/.test(site.args));
    expect(offenders).toEqual([]);
  });

  it('that appConfig points model_lib at the package', () => {
    const handler = sourceFiles().find(({ file }) => file === HANDLER).code;
    expect(handler).toMatch(/model_lib:\s*chrome\.runtime\.getURL\(\s*webllmModelLibPath\(/);
  });
});
