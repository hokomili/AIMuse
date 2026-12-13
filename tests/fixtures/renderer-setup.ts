import { startBundledEditorServer } from './editor-server';

// One read-only server per Playwright invocation. No project, browser storage
// or API state lives here. A worker restart never rebuilds the application.
export default async function startRendererFixtures() {
  const server = await startBundledEditorServer();
  process.env.AIMUSE_TEST_EDITOR_URL = server.url;
  return async () => {
    delete process.env.AIMUSE_TEST_EDITOR_URL;
    await server.close();
  };
}
