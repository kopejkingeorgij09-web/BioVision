const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');

const migrations = [
  '20261025_bioviz_core.sql',
  '20261026_phagi_core.sql',
  '20261026b_phagi_teacher_is_georgiy.sql',
  '20261028_ph_set_if_rev.sql',
  '20261104_shad_phagi_sync.sql',
  '20261104b_shad_phagi_tracker.sql',
  '20261104c_phagi_bamboo_bridge.sql',
  '20261105141901_shad_owner_homework_placement.sql',
  '20261118080148_phagi_occurrence_attachment.sql',
  '20261118084839_phagi_lesson_workspace.sql',
  '20261118092255_phagi_teaching_week_query.sql',
  '20261124092300_sync_shad_homework_hours.sql',
  '20261202182051_phagi_calendar_operations.sql',
  '20261202190504_phagi_calendar_deadlines.sql',
];
const forestMigration = '20261202194117_phagi_homework_forest.sql';
const folder = path.resolve(__dirname, '../../supabase/migrations');
const teacher = 'QA-FOREST-TEACHER';
const pupil = { uid: 'qa-forest-pupil', code: 'QA-FOREST-PUPIL', name: 'Ученица' };
const peer = { uid: 'qa-forest-peer', code: 'QA-FOREST-PEER', name: 'Другая ученица' };

async function forestDatabase(seedLegacy, { migrateForest = true } = {}) {
  const db = new PGlite({ extensions: { pgcrypto } });
  const calls = [];
  const errors = [];
  const interruptions = [];
  const faults = [];

  async function migrate(name) {
    await db.exec(await readFile(path.join(folder, name), 'utf8'));
  }

  async function rpc(fn, args) {
    const names = Object.keys(args);
    if (!/^(?:ph_|bv_)[a-z0-9_]+$/.test(fn) || names.some(name => !/^p_[a-z0-9_]+$/.test(name))) {
      throw new Error('RPC outside the test protocol');
    }
    const params = names.map((name, i) => `${name} => $${i + 1}`);
    const sql = `select to_jsonb(public.${fn}(${params.join(', ')})) as result`;
    const { rows } = await db.query(sql, Object.values(args));
    return rows[0].result === '' ? null : rows[0].result;
  }

  const set = (p_path, p_data, p_code = teacher) => rpc('ph_set', { p_code, p_path, p_data });
  const get = (p_path, p_code = teacher) => rpc('ph_get', { p_code, p_path });
  const forest = (p_code = pupil.code) => rpc('ph_forest_state', { p_code });

  try {
    await db.exec('create role anon; create role authenticated; create schema extensions;');
    for (const name of migrations) await migrate(name);
    await db.query("insert into public.bv_admin(secret_hash) values (encode(extensions.digest($1,'sha256'),'hex'))", [teacher]);
    for (const { uid, code, name } of [pupil, peer]) {
      await db.query('insert into public.ph_students(uid,code,name) values ($1,$2,$3)', [uid, code, name]);
    }
    await db.exec('set role anon');
    for (const { uid, name } of [pupil, peer]) await set(`people/${uid}`, { label: name, joinedAt: new Date().toISOString() });
    if (seedLegacy) await seedLegacy({ rpc, set, get });
    if (migrateForest) {
      await db.exec('reset role');
      await migrate(forestMigration);
      await db.exec('set role anon');
    }
  } catch (error) {
    await db.close();
    throw error;
  }

  async function attach(context, site) {
    const origin = new URL(site).origin;
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.route('**/rest/v1/rpc/*', async route => {
      const request = route.request();
      const fn = new URL(request.url()).pathname.split('/').pop();
      const args = request.postDataJSON() || {};
      calls.push({ fn, args });
      const fault = faults.find(item => item.matches(fn, args));
      if (fault) faults.splice(faults.indexOf(fault), 1);
      if (fault?.when === 'before') {
        interruptions.push({ fn, when: 'before' });
        return route.abort();
      }
      const headers = { 'access-control-allow-origin': '*' };
      try {
        const result = await rpc(fn, args);
        if (fault?.when === 'after') {
          interruptions.push({ fn, when: 'after' });
          return route.abort();
        }
        return route.fulfill({ json: result ?? null, headers });
      } catch (error) {
        errors.push({ fn, code: error.code, message: error.message });
        return route.fulfill({
          status: error.code === '42501' ? 403 : 400,
          json: { code: error.code, message: error.message }, headers,
        });
      }
    });
  }

  return { rpc, set, get, forest, attach, calls, errors, interruptions,
    fault(when, matches) { faults.push({ when, matches }); },
    close: () => db.close() };
}

module.exports = { forestDatabase, teacher, pupil, peer };
