import { createApp } from './app.js';
import { openDb } from './db.js';
import { ApplicationRepo } from './repo.js';

const port = Number(process.env.PORT ?? 3000);
const dbPath = process.env.DB_PATH ?? 'tracker.db';

const db = openDb(dbPath);
const server = createApp(new ApplicationRepo(db));

// 127.0.0.1 means "only this computer can connect". Your applications stay private.
server.listen(port, '127.0.0.1', () => {
  console.log(`Internship Tracker API running at http://127.0.0.1:${port}`);
  console.log(`Data file: ${dbPath}  (press Ctrl+C to stop)`);
});

// Close cleanly when you press Ctrl+C.
process.on('SIGINT', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});