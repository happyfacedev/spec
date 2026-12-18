import { finding } from '../core/findings';
import { PATTERNS } from '../core/ids';
import { allocationScope, isReservableId, nextAdditionId, occupiedIds } from '../core/spec-additions';
import { buildIndex, isLive, statusOf, type UnitIndex } from '../core/units';
import { relativeInside } from '../io/fs';
import { checkedOutLocalBranch, git, resolveBaseRef } from '../io/git';
import { updateSpecReservations, type SpecClaim, type SpecReservations } from '../io/spec-reservations';
import { ticketAt, ticketBranch } from '../io/ticket-git';
import type { Workspace } from '../io/workspace';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { type Out, json, ok } from './output';

export function proposalBranch(ws: Workspace): string | null {
  const branch = checkedOutLocalBranch(ws.projectRoot);
  const base = ws.config?.baseBranch ?? 'main';
  return branch !== null && /^ticket\/PROP-\d+$/.test(branch) && base !== branch && base !== `refs/heads/${branch}` ? branch : null;
}

const ticketId = (branch: string) => branch.slice('ticket/'.length);

function isProposal(ws: Workspace, branch: string): boolean {
  return ws.tickets.tickets.some((t) => t.id === ticketId(branch) && t.data.type === 'proposal' && t.data.status !== 'absorbed');
}

function reservationBase(ws: Workspace): string {
  const base = resolveBaseRef(ws.projectRoot, ws.config?.baseBranch ?? 'main');
  if ('error' in base) throw new Error(base.error);
  return base.tip;
}

function ticketHeads(root: string): Map<string, string> {
  const prefix = 'refs/heads/';
  const result = git(root, ['for-each-ref', '--format=%(refname)%09%(objectname)', prefix + 'ticket/']);
  if (result.code !== 0 || result.stderr !== '') throw new Error('cannot verify ticket branches for reservations');
  return new Map(result.stdout.trimEnd().split('\n').filter(Boolean).map((line) => {
    const [ref, tip] = line.split('\t');
    if (!ref?.startsWith(prefix + 'ticket/') || !tip || !PATTERNS.objectId.test(tip)) {
      throw new Error('cannot verify ticket branches for reservations');
    }
    return [ref.slice(prefix.length), tip];
  }));
}

function contains(root: string, commit: string, tip: string): boolean | null {
  const { code } = git(root, ['merge-base', '--is-ancestor', commit, tip]);
  return code === 0 ? true : code === 1 ? false : null;
}

const live = (index: UnitIndex, id: string): boolean => {
  const unit = index.byId.get(id);
  return unit !== undefined && isLive(statusOf(unit, index.byId));
};

/** Search committed changes since issuance, including drops between two reservation-aware reads. */
function dropped(indexes: readonly (UnitIndex | undefined)[], id: string): boolean {
  let committed = false;
  for (const index of indexes) {
    if (index === undefined) {
      committed = false;
    } else if (live(index, id)) {
      committed = true;
    } else if (committed) {
      return true;
    }
  }
  return false;
}

class ReservationContext {
  readonly root: string;
  readonly folder: string;
  readonly key: string;
  readonly heads: Map<string, string>;
  private readonly snapshots = new Map<string, ReturnType<typeof committedSpec>>();
  private readonly comparisons = new Map<string, readonly UnitIndex[]>();
  private readonly histories = new Map<string, readonly (UnitIndex | undefined)[]>();
  private readonly closed = new Map<string, boolean>();
  private readonly landed = new Map<string, boolean | null>();

  constructor(readonly ws: Workspace, readonly base: string, readonly issued: SpecReservations) {
    this.root = ws.projectRoot;
    this.folder = specFolder(ws);
    const key = ws.ticketGit.repoTop === null ? null : relativeInside(ws.specRoot, ws.ticketGit.repoTop);
    if (key === null) throw new Error('cannot locate the spec within the Git repository');
    this.key = key || '.';
    this.heads = ticketHeads(this.root);
    if (!this.specAt(base)) throw new Error('cannot read the configured base spec');
  }

  specAt(commit: string): ReturnType<typeof committedSpec> {
    if (!this.snapshots.has(commit)) this.snapshots.set(commit, committedSpec(this.root, this.folder, commit));
    return this.snapshots.get(commit) ?? null;
  }

  ancestors(tip: string): readonly UnitIndex[] {
    const known = this.comparisons.get(tip);
    if (known) return known;
    const forks = commonAncestors(this.root, this.base, tip).map((commit) => this.specAt(commit)?.index);
    if (forks.length === 0 || !forks.every((index) => index !== undefined)) {
      throw new Error('cannot read the common ancestor with the configured base');
    }
    this.comparisons.set(tip, forks);
    return forks;
  }

  private isClosed(branch: string): boolean {
    if (!this.closed.has(branch)) {
      const id = ticketId(branch);
      const archived = this.ws.ticketGit.archives?.get(id);
      const path = archived ?? `${this.ws.ticketsRel}/${id}.md`;
      const closed = this.ws.ticketsInRepo ? ticketAt(this.root, this.base, path)?.data.status === 'absorbed'
        : this.ws.tickets.tickets.some((t) => t.id === id && t.data.status === 'absorbed');
      this.closed.set(branch, closed);
    }
    return this.closed.get(branch) === true;
  }

  private onBase(tip: string): boolean | null {
    if (!this.landed.has(tip)) this.landed.set(tip, contains(this.root, tip, this.base));
    return this.landed.get(tip) ?? null;
  }

  private history(start: string, tip: string): readonly (UnitIndex | undefined)[] {
    const key = start + ':' + tip;
    const seen = this.histories.get(key);
    if (seen) return seen;
    // On a rewritten branch, use its current history from the fork with the base.
    const forks = contains(this.root, start, tip) === false ? commonAncestors(this.root, this.base, tip) : [start];
    const log = forks.length === 0 ? null : git(this.root,
      ['--literal-pathspecs', 'log', '--first-parent', '--full-history', '--reverse', '--format=%H', tip, '--not', ...forks, '--', this.folder]);
    const commits = log?.code === 0 && log.stderr === '' ? log.stdout.trim().split('\n').filter(Boolean) : [];
    const indexes = commits.map((commit) => this.specAt(commit)?.index);
    this.histories.set(key, indexes);
    return indexes;
  }

  reconcile(): void {
    for (const [id, claim] of this.issued) {
      if (claim === null || claim.folder !== this.key) continue;
      const tip = this.heads.get(claim.branch);
      const landed = tip !== undefined && (!claim.startedOnBase || tip !== claim.tip) && this.onBase(tip) === true;
      if (tip === undefined || this.isClosed(claim.branch) || landed || (tip !== claim.tip && dropped(this.history(claim.tip, tip), id))) {
        this.issued.set(id, null);
      }
    }
  }

  owner(branch: string, expectedTip?: string): SpecClaim {
    const tip = this.heads.get(branch);
    if (!isProposal(this.ws, branch) || this.isClosed(branch) || tip === undefined || (expectedTip !== undefined && tip !== expectedTip)) {
      throw new Error(`cannot verify the live proposal on ${branch}`);
    }
    const startedOnBase = this.onBase(tip);
    if (startedOnBase === null || !this.specAt(tip)) {
      throw new Error(`cannot compare ${branch} with the configured base`);
    }
    this.ancestors(tip);
    return { branch, folder: this.key, tip, startedOnBase };
  }

  legacyIds(branch: string): Set<string> {
    const ids = new Set<string>();
    for (const [other, tip] of this.heads) {
      if (other === branch || this.onBase(tip) !== false || this.isClosed(other)) continue;
      const forks = commonAncestors(this.root, this.base, tip).map((commit) => this.specAt(commit)?.index);
      const proposed = this.specAt(tip);
      if (!proposed || forks.length === 0 || forks.some((index) => !index)) continue;
      const prior = forks.flatMap((index) => index ? [occupiedIds(index)] : []);
      for (const id of occupiedIds(proposed.index)) {
        if (!prior.some((taken) => taken.has(id))) ids.add(id);
      }
    }
    return ids;
  }
}

function reservationTransaction<T>(ws: Workspace, base: string, run: (context: ReservationContext) => T): T {
  return updateSpecReservations(ws.projectRoot, (issued) => {
    const context = new ReservationContext(ws, base, issued);
    context.reconcile();
    return run(context);
  });
}

export function readReservations(ws: Workspace, base: string): SpecReservations {
  return reservationTransaction(ws, base, ({ issued }) => issued);
}

/** A reserved scenario also keeps its feature number unavailable to feature allocation. */
export function addIssuedIds(taken: Set<string>, issued: SpecReservations): void {
  for (const id of issued.keys()) {
    taken.add(id);
    taken.add(id.split('/')[0] ?? id);
  }
}

function issue(issued: SpecReservations, owner: SpecClaim, id: string): string {
  if (!isReservableId(id) || issued.has(id)) throw new Error(`cannot issue reservation for ${id}`);
  issued.set(id, owner);
  return id;
}

function allocate(scope: string, taken: Set<string>, issued: SpecReservations, owner: SpecClaim): string {
  const slot = allocationScope(scope);
  if (!slot) throw new Error(`unknown scope ${scope}`);
  const id = issue(issued, owner, nextAdditionId(slot, taken));
  taken.add(id);
  return id;
}

function authoringIds(context: ReservationContext, index: UnitIndex, branch: string): Set<string> {
  const base = context.specAt(context.base);
  const taken = new Set([...occupiedIds(index), ...context.legacyIds(branch)]);
  if (base) for (const id of occupiedIds(base.index)) taken.add(id);
  addIssuedIds(taken, context.issued);
  return taken;
}

function scopeSeed(context: ReservationContext, scope: string, owner: SpecClaim): string {
  if (scope === 'INV' || scope === 'ADR') return scope + '-000';
  const prefix = context.ws.spec.modules.find((m) => m.id === scope && isLive(m.status))?.prefix;
  if (prefix !== undefined) return prefix + '-000';
  const feature = context.specAt(context.base)?.index.byId.get(scope);
  const claim = context.issued.get(scope);
  const inherited = feature?.type === 'feature' && isLive(feature.status)
    && context.ws.spec.features.some((unit) => unit.id === scope && isLive(unit.status))
    && context.ancestors(owner.tip).every((ancestor) => live(ancestor, scope));
  const reserved = claim?.branch === owner.branch && claim.folder === owner.folder && allocationScope(scope)?.kind === 'feature';
  if (inherited || reserved) {
    return scope + '/S0';
  }
  throw new Error(`unknown scope ${scope}`);
}

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export function reservationRefused(message: string): Out {
  return { stdout: '', stderr: `spec reserve: ${message}\n`, code: 1 };
}

export function cmdReserve(ws: Workspace, scope: string, format: string): Out {
  const branch = proposalBranch(ws);
  if (branch === null) return reservationRefused('select a proposal ticket checkout');
  try {
    const id = reservationTransaction(ws, reservationBase(ws), (context) => {
      const owner = context.owner(branch);
      const seed = scopeSeed(context, scope, owner);
      if (ws.unreadable.length > 0 || ws.spec.parseFindings.some((f) => f.severity === 'error')) {
        throw new Error('cannot read the proposal spec');
      }
      return allocate(seed, authoringIds(context, buildIndex(ws.spec), branch), context.issued, owner);
    });
    return format === 'json' ? json(id) : ok(id + '\n');
  } catch (error) {
    return reservationRefused(reason(error));
  }
}

export function reservationFindings(ws: Workspace, files: readonly string[] | null) {
  const branch = proposalBranch(ws);
  if (branch === null || !isProposal(ws, branch)) return [];
  const selected = (path: string) => files === null || files.includes(path);
  try {
    return reservationTransaction(ws, reservationBase(ws), (context) => {
      const owner = context.owner(branch);
      const prior = context.ancestors(owner.tip).map(occupiedIds);
      const current = buildIndex(ws.spec);
      return current.definitions.flatMap((unit) => {
        if (!isReservableId(unit.id) || !isLive(statusOf(unit, current.byId)) || !selected(unit.file) || prior.some((ids) => ids.has(unit.id))) return [];
        const claim = context.issued.get(unit.id);
        if (claim?.branch === branch && claim.folder === owner.folder) return [];
        const scope = unit.type === 'feature' ? unit.module : allocationScope(unit.id)?.scope;
        return [finding('L042', unit.file, unit.line, unit.id, `${unit.id} has no live reservation for this ticket branch`,
          `run spec reserve ${scope} and use the returned ID in the definition and its references`, 'warning')];
      });
    });
  } catch (error) {
    return selected('config.json') ? [finding('L042', 'config.json', 1, null, `cannot check reservations: ${reason(error)}`,
      'restore access to the configured base and shared reservation state', 'warning')] : [];
  }
}

export function reserveSplitIds(ws: Workspace, branch: string, index: UnitIndex, seed: string, scenarios: number): string {
  return reservationTransaction(ws, reservationBase(ws), (context) => {
    const owner = context.owner(branch);
    const taken = authoringIds(context, index, branch);
    const feature = allocate(seed, taken, context.issued, owner);
    for (let n = 1; n <= scenarios; n++) issue(context.issued, owner, `${feature}/S${n}`);
    return feature;
  });
}

export function reserveReplacements<T>(
  ws: Workspace, id: string, tip: string, base: string, publish: boolean,
  plan: (issued: SpecReservations) => { result: T; ids: readonly string[] },
): T {
  return reservationTransaction(ws, base, (context) => {
    const owner = context.owner(ticketBranch(id), tip);
    const { result, ids } = plan(context.issued);
    if (publish) for (const replacement of ids) issue(context.issued, owner, replacement);
    return result;
  });
}

export function releaseReservations(ws: Workspace, branch: string, ids: readonly string[]): void {
  if (ids.length === 0) return;
  updateSpecReservations(ws.projectRoot, (issued) => {
    for (const id of ids) if (issued.get(id)?.branch === branch) issued.set(id, null);
  });
}
