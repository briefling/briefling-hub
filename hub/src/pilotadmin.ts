// Pilot requests for the platform admin (plan « Plateforme publique » step 2): the sign-ups of the public form
// (hub/src/pilot.ts) listed in the app, and « Accept » = the account is created (Cognito invitation mail) or found by
// its e-mail, then validated (hub/src/accounts.ts), so it may create its own spaces. Global admins only: the list holds
// names and e-mail addresses. Never a space's content. A module without on/off, plugged in through hub/src/modules.ts.
// A new sign-up (hub/src/pilot.ts) rings every global admin: push « new pilot request » and a row in the bell's
// history, opening Platform › Requests; neither says who asked (lock screen, logs).
import type { HubFrame, PilotRequest, PushPayload, Principal } from '../../protocol/frames.ts';
import { PILOT_SPACE } from '../../protocol/notiflog.ts';
import { translate } from '../../client/src/i18n.ts';
import { setValidated } from './accounts.ts';
import type { PilotItem } from './pilot.ts';
import { badgeCounter, pushTopic, type PushDeps, type PushOut } from './push.ts';
import { logNotif } from './notiflog.ts';
import { need, str, type Deps } from './router.ts';
import type { HubModule } from './modules.ts';

type Reply = (f: HubFrame) => Promise<boolean>;

/** What the admin sees of a sign-up: its fields, never the rate-limit keys nor the TTL. */
export const pilotView = (p: PilotItem): PilotRequest => ({ id: p.id, at: p.at, status: p.status, name: p.name, email: p.email, company: p.company,
  role: p.role, teamSize: p.teamSize, agents: [...p.agents], ...(p.linkedin ? { linkedin: p.linkedin } : {}), ...(p.lang ? { lang: p.lang } : {}),
  ...(p.account ? { account: p.account } : {}), ...(p.acceptedAt ? { acceptedAt: p.acceptedAt } : {}) });

async function list(deps: Deps): Promise<PilotRequest[]> {
  // Rejected ones stay out (purged by the TTL); the newest first.
  return (await deps.store.listPilots()).filter(p => p.status !== 'rejected').map(pilotView).sort((a, b) => b.at - a.at);
}

/** « Accept »: the account (invited when none has this e-mail), validated, then the request marked accepted. Each step
 *  is idempotent: a second click finds the account and validates it again, no second mail. */
async function accept(deps: Deps, who: Principal, pid: string): Promise<'invited' | 'existing'> {
  const p = (await deps.store.listPilots()).find(x => x.id === pid);
  need(!!p && p.status !== 'rejected', 'not_found');
  need(!!deps.users, 'invites_off');
  const found = await deps.users!.findByEmail(p!.email);
  const { id: account, created } = found[0] ? { id: found[0], created: false } : await deps.users!.invite(p!.email);
  await setValidated(deps, account, true);
  need(await deps.store.setPilotAccepted(pid, account, deps.now()), 'not_found');
  console.log('pilot_accepted', JSON.stringify({ id: pid, by: who.id, account, created })); // never the name nor the e-mail
  return created ? 'invited' : 'existing';
}

/** Push of a new request: fixed words, never its name, company nor e-mail; opens Platform › Requests. */
export const pilotPushPayload = (lang: 'en' | 'fr', badge?: number): PushPayload =>
  ({ title: translate(lang, 'notif_pilot_title'), body: translate(lang, 'notif_pilot_body'), space: PILOT_SPACE, view: 'pilots', ...(badge === undefined ? {} : { badge }) });

/** Push job of a new sign-up (queued by handlers/pilot.ts): its id only. */
export interface PilotPushJob { pilot: string }

/** To every global admin (read now, devices or not for the history): one row in the bell, one push per device. */
async function sendPilotPush(deps: PushDeps, job: PilotPushJob): Promise<PushOut> {
  const out: PushOut = { sent: 0, gone: 0, failed: 0 };
  const admins = [...new Set(await deps.store.listAdmins())];
  if (!admins.length) return { ...out, skipped: 'no_admin' };
  await logNotif(deps.store, admins, (deps.now ?? Date.now)(), `pilot:${job.pilot}`, { kind: 'pilot', space: PILOT_SPACE, ref: job.pilot });
  const badgeOf = badgeCounter(deps.store);
  for (const admin of admins) {
    const subs = await deps.store.listPushes(admin);
    const badge = subs.length ? await badgeOf(admin) : undefined;
    for (const sub of subs) {
      let status = 0;
      try { status = await deps.send(sub, JSON.stringify(pilotPushPayload(sub.lang, badge)), pushTopic('pilots')) } catch { status = 0 }
      if (status >= 200 && status < 300) out.sent++;
      else if (status === 404 || status === 410) { out.gone++; await deps.store.deletePush(admin, sub.id); }
      else out.failed++;
    }
  }
  return out;
}

export const pilotAdmin: HubModule = {
  prefix: 'pilots',
  push: { owns: (j: any) => !!j && typeof j.pilot === 'string' && Object.keys(j).length === 1, label: () => 'pilot', send: sendPilotPush },
  async human(deps: Deps, who: Principal, f: any, reply: Reply) {
    need(str(f.client_id, 64));
    need(await deps.store.isAdmin(who.id), 'forbidden');
    if (f.type === 'pilots.list') return void await reply({ v: 2, type: 'pilots', client_id: f.client_id, list: await list(deps) });
    if (f.type === 'pilots.accept') {
      need(typeof f.id === 'string' && /^[0-9TZ]{8,24}-[0-9a-f]{8}$/.test(f.id), 'bad_frame'); // pilotId (hub/src/pilot.ts)
      const result = await accept(deps, who, f.id);
      return void await reply({ v: 2, type: 'pilots', client_id: f.client_id, list: await list(deps), accepted: { id: f.id, result } });
    }
    need(false, 'unknown_type');
  },
};
