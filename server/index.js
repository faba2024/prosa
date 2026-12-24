import app from './app.js';
import { tick, recover } from './engine.js';
const port = Number(process.env.PORT) || 3000;
recover();
setInterval(tick, 3000);
app.listen(port, () => console.log(`Prosa em http://localhost:${port}`));
