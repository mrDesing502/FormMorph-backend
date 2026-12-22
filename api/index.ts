import { createApp } from '../src/app.js';
import { ensureIndexesOnStartup } from '../src/shared/indexes.js';

// Sin `await`: no retrasa la primera petición.
void ensureIndexesOnStartup();

export default createApp();
