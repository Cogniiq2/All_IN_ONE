// Side-effect module: imported FIRST by worker-entry.ts so the guard wraps
// globalThis.fetch before the OpenNext worker (and any client it builds) is
// evaluated. See lib/platform/preview-sandbox.ts.
import { installPreviewSandbox } from './preview-sandbox';

installPreviewSandbox();
