// spec ticket advance after a spec-writer stage adds the features the gate's scope rule requires.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GateResult } from '../../src/core/gate';
import { gitFixture, report, validSpecWriterChecklist } from '../helpers';
import { advanceMember, feature, featurePath, scenario } from './member-overlap-fixture';
import { invoke, replace, ticket, ticketPath, tree, write } from './next-waits-fixture';
import { overlapTicket } from './overlap-fixture';
import { commit, setTicket } from './stage-selection-fixture';

const fx = gitFixture('spec-advance-scope', { setup(dir) {
  setTicket(dir, 'PROP-201', (source) => source.replace('changed: []', 'changed: [PRV-002]'));
} });
afterAll(fx.cleanup);

describe('spec ticket advance, scope', () => {
  it('PIP-008/S19 The features the gate\'s scope rule requires are added', async () => {
    expect((await fx.spec('', 'ticket', 'start', 'PROP-201', 'spec-writer')).code).toBe(0);
    const priorContract = join(fx.repo, 'spec/modules/conversation/contracts.md');
    const original = readFileSync(priorContract, 'utf8');
    writeFileSync(priorContract, original.replace('Delivery details.', 'Delivery details and retry metadata.'));
    commit(fx, 'Earlier edit to conversation.Message.meta');
    writeFileSync(priorContract, original);
    // The stage extends the contract itself; SET-002 is not in the ticket's touches.
    const contracts = join(fx.repo, 'spec/modules/settings/contracts.md');
    writeFileSync(contracts, readFileSync(contracts, 'utf8').replace('The credential used to call one provider.', 'The stored credential used to call one provider.'));
    const msg = report('role: spec-writer\nticket: PROP-201\nresult: done\nsummary: Extended the API key\nchanged: [settings.ApiKey]\n' + validSpecWriterChecklist('SET-002/S1'));
    const adv = await fx.spec(msg, 'ticket', 'advance', 'PROP-201');
    expect(adv.code, adv.stderr).toBe(0);
    const lines = adv.stdout.split('\n');
    expect(lines[0]).toBe('PROP-201 spec-writer: Extended the API key');
    expect(lines[1]).toBe('next: spec-review');
    expect(lines[2]).toBe('scope: added SET-002 to changed');
    expect.soft(lines[3]).toBe('scope: removed PRV-002 from changed');
    expect(fx.ticket('PROP-201')?.changed).toEqual(expect.arrayContaining(['settings.ApiKey', 'SET-002']));
    expect.soft(fx.ticket('PROP-201')?.changed).not.toContain('PRV-002');
    const gate = JSON.parse((await fx.spec('', 'gate', 'PROP-201', '--format', 'json')).stdout) as { blockers: { kind: string; id: string }[] };
    expect(gate.blockers.filter((b) => b.kind === 'scope_gap' && b.id === 'SET-002')).toEqual([]);

    const id = 'PROP-201';
    const secret = 'settings.ApiKey.secret';
    const label = 'settings.ApiKey.label';
    const path = 'spec/modules/settings/contracts.md';
    const memberFx = gitFixture('spec-advance-member-scope', { setup(dir) {
      write(dir, ticketPath(id), overlapTicket(id, { touches: [secret], status: 'in_progress', stage: 'spec-writer' }));
      replace(dir, path, '### settings.MissingApiKey', `#### ${label}\nDisplay name. Type: string\n\n### settings.MissingApiKey`);
      for (const [writer, member] of [['SET-003', secret], ['SET-004', label]] as const) {
        write(dir, featurePath(writer, 'settings'), feature(writer, [scenario(1, 'it writes ' + member)], {
          module: 'settings', links: [`writes: [${member}]`],
        }));
      }
    } });
    const dir = tree(memberFx, id);
    replace(dir, path, 'The secret value of the key.', 'The secret value used to call the provider.');
    const recorded = await advanceMember(dir, id, secret, 'SET-003/S1');
    expect(recorded.code, recorded.stderr || recorded.stdout).toBe(0);
    const changed = ticket(dir, id)?.changed ?? [];
    expect(changed).toEqual(expect.arrayContaining([secret, 'SET-002', 'SET-003']));
    expect(changed).not.toContain('settings.ApiKey');
    expect(changed).not.toContain('SET-004');
    const notice = recorded.stdout.split('\n')[2];
    expect(notice).toBe('scope: added SET-002, SET-003 to changed');

    const memberGate = await invoke(dir, ['gate', id, '--format', 'json']);
    const { blockers } = JSON.parse(memberGate.stdout) as typeof gate;
    expect(blockers.filter((b) => b.kind === 'scope_gap' && b.id === 'SET-004')).toEqual([]);
  }, 60_000);

  it('TKT-008/S20 A deprecated writer does not block the gate after recording', async () => {
    const id = 'PROP-939';
    const secret = 'settings.ApiKey.secret';
    const scopeFx = gitFixture('spec-advance-deprecated-writer', { setup(dir) {
      write(dir, ticketPath(id), overlapTicket(id, { touches: [], status: 'in_progress', stage: 'spec-writer' }));
      replace(dir, 'spec/modules/settings/features/SET-002-manage-api-keys.md', 'writes: [settings.ApiKey]', `writes: [${secret}]`);
      const deprecated = feature('SET-003', [scenario(1, `it writes ${secret}`)], {
        module: 'settings', links: [`writes: [${secret}]`],
      }).replace('status: active', 'status: deprecated');
      write(dir, featurePath('SET-003', 'settings'), deprecated);
    } });
    const dir = tree(scopeFx, id);
    replace(dir, 'spec/modules/settings/contracts.md', 'The secret value of the key.', 'The secret value used to call the provider.');

    const recorded = await advanceMember(dir, id, secret, 'SET-002/S1');
    expect(recorded.code, recorded.stderr || recorded.stdout).toBe(0);
    const changed = ticket(dir, id)?.changed;
    expect(changed).toEqual(expect.arrayContaining([secret, 'SET-002']));
    expect(changed).not.toContain('SET-003');

    const gate = await invoke(dir, ['gate', id, '--format', 'json']);
    const { blockers } = JSON.parse(gate.stdout) as GateResult;
    expect(blockers.filter((blocker) => blocker.kind === 'scope_gap')).toEqual([]);
  }, 60_000);
});
