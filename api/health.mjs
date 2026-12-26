import {databaseStatus} from '../backend/db.mjs';
import {cacheStatus} from '../backend/cache.mjs';
import {json, publicCloudConfig} from '../backend/cloud-config.mjs';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return json({error: 'Method not allowed.'}, 405);
    const [db, cache] = await Promise.all([databaseStatus(), cacheStatus()]);
    const config = publicCloudConfig();
    const ok = !db.configured || db.connected;
    return json({
      ok,
      services: {
        database: db,
        cache,
        relay: {configured: config.relay},
        oauth: {google: Boolean(config.oauth.google), dropbox: Boolean(config.oauth.dropbox)},
        ai: {configured: config.ai}
      }
    }, ok ? 200 : 503);
  }
};
