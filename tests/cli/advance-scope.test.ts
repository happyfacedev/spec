// spec ticket advance after a spec-writer stage adds the features the gate's scope rule requires.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitFixture, report, validSpecWriterChecklist } from '../helpers';
import { advanceMember, feature, featurePath, scenario } from './member-overlap-fixture';
import { invoke, replace, ticket, ticketPath, tree, write } from './next-waits-fixture';
import { overlapTicket } from './overlap-fixture';

const fx = gitFixture('spec-advance-scope');
afterAll(fx.cleanup);

describe('spec ticket advance, scope', () => {
  it('PIP-008/S19 The features the gate\'s scope rule requires are added', async () => {
    expect((await fx.spec('', 'ticket', 'start', 'PROP-201', 'spec-writer')).code).toBe(0);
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
    expect(fx.ticket('PROP-201')?.changed).toEqual(expect.arrayContaining(['settings.ApiKey', 'SET-002']));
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
    expect(changed).toEqual(expect.arrayContaining(['settings.ApiKey', secret, 'SET-002', 'SET-003']));
    expect(changed).not.toContain('SET-004');
    const notice = recorded.stdout.split('\n')[2];
    expect(notice).toBe('scope: added SET-002, SET-003 to changed');

    const memberGate = await invoke(dir, ['gate', id, '--format', 'json']);
    const { blockers } = JSON.parse(memberGate.stdout) as typeof gate;
    expect(blockers.filter((b) => b.kind === 'scope_gap' && b.id === 'SET-004')).toEqual([]);
  }, 60_000);
});
