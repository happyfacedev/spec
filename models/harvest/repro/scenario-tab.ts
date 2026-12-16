import { coversScenario, scenarioOfTest } from '../../../src/core/test-report';
import { finish } from './_fixture';

const names = ['PRV-001/S9\tRemoved', 'PRV-001 S9\tRemoved', 'PRV-001/S9 Removed', 'PRV-001 S9 Removed'];
const result = names.map((name) => [name, scenarioOfTest(name), coversScenario(name, 'PRV-001/S9')]);
finish(result, names.map((name, i) => [name, i < 2 ? null : 'PRV-001/S9', i >= 2]));
