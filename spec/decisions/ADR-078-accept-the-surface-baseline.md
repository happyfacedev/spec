---
id: ADR-078
title: "Accept the baseline of observable names no spec unit names yet"
status: accepted
---
## Decision
Accept the 91 entries of `models/completeness/known-unspecified.json` as the starting baseline of the surface check: the CLI's commands, options,
config keys, environment variables, repository paths and problem kinds that no rule, scenario, contract field or module Owns line names
today. Each is an addition against `main`, which had no surface check, so each needs a person's approval; the digest is what
`npm run models -- --guard <base>` prints after `approval required`.

approves: 1593855e2e46b9e88ccae1ac235963cb273ef0791b558aa2dc9caba2571ea3d3  command / hook git commit-msg
approves: 38d750f92c6025e0b89d5011592cdd13c53283eacbb775a5694d04d4be6f406d  command / hook git pre-commit
approves: 570a0ba7f86f834b7d456aa7ecd8f847e91edb21a3b88073a8fb8c28d95953ac  command / hook git pre-merge-commit
approves: c18aa651791b29ac1f6c77f382d4b85504e4c8a66513ceb6fbb6fe00f1d9f46d  command / hook git
approves: 8cb6825d0b04884ba0e94f29f008620b69ed9dbc0aa91b57514ee6f5eacf07e7  config / spec/config.json / delegation.<key>.spec-writer
approves: 88e9294dce5839975583613f104c6ad75dd6b060981c0373da045dd515e85681  config / spec/config.json / tickets.archiveOnMerge
approves: e5719ceca58fae53c528c3d1a12428e42b1d1570d0d866378afe58256d4f6739  config / spec/config.local.json / delegation.<key>.spec-writer
approves: ec452e477237a6f708ee88669ddf2afb495a18bdf4be5b5c43a01256e5372d3d  config / spec/config.local.json / unavailableModels.fable
approves: 6f6fa5e0bb43e4897a8d06db96bfbc905a732fa308103dbb56500736c3921e1c  config / spec/config.local.json / unavailableModels.haiku
approves: 3e71d7e4b6a2fdf11eeefade8f3f537998b149e67f29f4f8b2d8f3cd02a438b0  environment / GIT_ALTERNATE_OBJECT_DIRECTORIES
approves: 70c5b0c8c4bb11d30b9f82fa7e8ca4411101e8226c423e7e00a1e63ce08e270a  environment / GIT_CEILING_DIRECTORIES
approves: da08f698c5fdd405596e25e55de6157bd6c3ead44105745ee7511a9f453cbd56  environment / GIT_COMMON_DIR
approves: 58baa5926983d009f7c978fce3a7eab56f5c5b5506ded67bd4577685081061a3  environment / GIT_CONFIG
approves: 5f66fe2b9f324e9cb2d4c80e92ee4078461b7482a844c37633bf19bc87fb4e34  environment / GIT_CONFIG_COUNT
approves: b3f5095584408234af7394167e9e3ca8bd73c3649e88998866d4d42834c1beb2  environment / GIT_CONFIG_KEY_<n>
approves: 956d7d386362a2f9dee08281331833fa26e7f89e86cc832c5669c34bd87db751  environment / GIT_CONFIG_PARAMETERS
approves: b6dc142299fa7af411c65ac244d88e7a37845835e5f76a5551aad347c99804ca  environment / GIT_CONFIG_VALUE_<n>
approves: ed389fc6d67f406482bd675fd2696240804f18dabffe00830bc4dd8741ec0f48  environment / GIT_DISCOVERY_ACROSS_FILESYSTEM
approves: c1abd526442dab2cee1f719d5aa812ad6e705e420bd92dfa6928d60a29315001  environment / GIT_GRAFT_FILE
approves: 58b156c9a61e19d5e31f0b1d90418b119d5efdc43600cfe3e277c1714d967f09  environment / GIT_IMPLICIT_WORK_TREE
approves: aeb32a479f08aed0ea44b3c4ba308d5250689bc351999d5d191004869a99c0fa  environment / GIT_INDEX_FILE
approves: 7daf010b1b0dad4a9ce8d440895898e82508bf28087a56eac0aa21e3a3b0ddfc  environment / GIT_NAMESPACE
approves: b2577e705b788d4b1305e4d74ad33f95822c078d0d977b2edaa0b88b40220879  environment / GIT_NO_REPLACE_OBJECTS
approves: f3b31856cd4d7c3714868f9bac1acb78f0e153a50ff314d5263a159c535274d2  environment / GIT_OBJECT_DIRECTORY
approves: d0997f446442d6ec2c3a824e6b86316064934708d34bea3cf6b9cc52347a1894  environment / GIT_PREFIX
approves: d18af14d48a82159c7a1de0cba2e9cffa298fb0fd28bd71e05aed55456ff878d  environment / GIT_QUARANTINE_PATH
approves: 986574bc3d230530ffb8ae2d38b6110fababadcf8fac41bb1e1e9b6f173e1a8e  environment / GIT_REPLACE_REF_BASE
approves: f7de964539405a6be5675fa03525cf1f8c211249fc73c4c1cd70046ddf749209  environment / GIT_SHALLOW_FILE
approves: 290b9925b83d074d3ac2c50afe8e5585240b6a581e055a769b36dc1bd5fc1f76  environment / GIT_WORK_TREE
approves: 57a69f4996f2f76e8d8890b6a9622e30ac0548dcbb36e19e486ff40050f2c8ae  environment / SPEC_CLI_DELEGATED
approves: d2aef750ddab87e1fcd114b5fa835f9b75bd94c6806122d56ebab5876b312a8a  environment / SPEC_PLUGIN_VERSION
approves: ddddb03928bcc88739193f1e82b8f482731d18ea3c36c2184be2f015cca6d71c  option / bypass / --status
approves: dd8ff0fa2b98487ed7a5073a2a419733c842593122a20afebf54f23aa5ee6912  path / .claude-plugin/plugin.json
approves: 37a7cd1fa5f70de79775d1393492d43c4bfd92b702ecc108c958aa9cec53bebc  path / .claude/agents/overseer.md
approves: b11bf28aceec3f9f77f0ffbfe21394d4e18cd268dc5c55d509fd585efbbfa370  path / .claude/skills/<skillName>/scripts
approves: e35323b46a4b8efe9f70ead3320da416e98a583d5d7c49e0306c9695d9b0353a  path / .claude/skills/<slug>-spec
approves: da0c4d462353aa94f7b0a6194f09322234d8ede84c8641e2febd37ec52ba7a2f  path / .claude/skills/<slug>-spec/scripts/spec
approves: e29a13b1fd3557e648c2b3d6b86e42d83fdc237674923526a2081f32cc9880a0  path / .claude/skills/<slug>-spec/scripts/spec.cjs
approves: a81b2935c72c4ea31806421d4f02fced1b7434fc0d24d3f6527218de095025f0  path / .git/MERGE_MSG
approves: c21115e130feb20e0ac4c9c996655ca32c63e1d7391b020ffbc4998700dd822d  path / .git/config
approves: 102e14ab2f500282f5e0cd92f715d809e8f6ce3f12171f741146fea27f6bcc4c  path / .git/index
approves: d81bf17289391bd2200fb44d32a63c9e62179269e196b03f18bab369685984c9  path / .git/objects
approves: 4a26b8991bbfaec744672dd4bea7208e9ee015032c6f0653205f63dd626f80b2  path / .git/refs
approves: 84aac831ab0c9c280d953b7a286d687953752f9c7575f06628a6695bd24cd437  path / .git/spec-bypass.json
approves: ec4e75a25332703be81e96b4fee60a904f94e1f66a83c99295ba5cc2260bf3ed  path / .git/spec-setup-failed
approves: 57afa086e2f46ebd3b5d222eff5995281b2a0ae4c1270fd4690d0104c7b488d6  path / .git/spec-test-runs/<pid>
approves: fe80ff82de128443a9c5cad1b7c9def48838298167399b50b4f1ba68e23c0915  path / .git/spec/check-runs/<hash>.json
approves: 858d59bad7cc7229b41913302f44125864806ee52b6e0c3ad12f5c784e1134b2  path / .git/spec/commit-token
approves: e9778cf8b797d5fc3cb1ccab6401aaff9c843feb277343e852a8931aaaa40625  path / .git/spec/generated-stage.lock
approves: 6e7a55f2bf9b1875f1b3116158b544b410c67a8436f797c9394b85e56e8bbfd8  path / .git/spec/merge.lock
approves: 5764574345ebf9340ee290ad4ddc29228653e7468e1f2918ebccf8fefb613213  path / .git/spec/reports/<ticket>.md
approves: 72191be728c9e74535dd485e874f809b937a0adfd5b2937a3f405b0c640c7b84  path / .git/spec/reports/<ticket>.transcript
approves: 85b70a814bafc0dfd23e150c766fcf9cb43bdaa3438d306c5f57d2a928fb9b51  path / .git/spec/stash.lock
approves: 8482df38d0ec029f07410ec6f89f3fe682e4df435889af88f23c1cc285b3f205  path / .git/spec/subagent-stop
approves: 6e3fd1b5ddb12ff523e7b97bf23fe323f37db6366a00e59f4942812433a864a9  path / .git/spec/subagent-stop/<agent>.asked
approves: 9cacc63737259b036a0cfde8ba59a5172163718954ca3d9595e43760d3b32045  path / .git/spec/test-runs/<ticket>.proof.json
approves: d2de2d52247e302c9522f0f0bc9bb2eb0fa541cd32eb47d1955e053a18b8f3de  path / .git/spec/ticket-store-<ticket>.lock
approves: 4cfcc6caad29f74aacab180448f285d0798f188e5a61c219366048f2782a30b2  path / spec/core/glossary/<name>.md
approves: 4b8c117278980f3cab6455826186ea29f468aed9b689bed5de0f0f562cb72700  path / spec/core/invariants/<name>.md
approves: f081bd6fa4aa79665fe7fa0800edd9ba441f3553d6bc1e60194301da2f7498a9  path / spec/decisions/<name>.md
approves: 45d0b5ba042bb9819b79a345938323424376dd2218e725aae5d2043c7f751d4b  path / spec/modules/<module>/contracts/<name>.md
approves: 60b3d9e4238b6af2b4a2d64a2647eefe4431ea3bbf1096ff1e15ac8b6de269e1  path / spec/modules/<module>/features/<name>.md
approves: 57c57d107f84264816ccae42badf94cd794eae7efc1f9a081339b2f92e4ab47e  path / spec/roles/<name>.md
approves: 1aa771aa7c9f7c0ac7ac812a378e464c2c96a130239fb7e05c6097f89cab835b  path / spec/roles/_shared.md
approves: a7fd2ffad694c1cda0487c4867c4fbc59400e001c5387a57cd65157de011edc3  path / spec/ui/<name>.md
approves: 2e6176f323b17be8881097720a2d76e4821e2f31d400fb217d058e6555d7be66  path / tickets/<ticket>.events.jsonl
approves: 4a6c8231f07bdd05daa1ca9b39da3f774e58a96ede9fc9bda6c8995a2019bbda  path / tickets/archive
approves: 5219608b1db1b700072c60f70a2620a0675942c01b4794c0a7df8c3f5a535a23  path / tickets/archive/<year>/<ticket>.events.jsonl
approves: 5feb57fa80ccae2959cab1be2c31f92d7fe0cfbbd527c4255dfbc2673a38d537  path / tickets/archive/<year>/<ticket>.md
approves: f51bcc43c6276d900f2c5755df700dee5f773ee136ffb6221425148703c90de1  problem / lint code / L039
approves: 63e358842a834b5e4870d89c81b2f01bd03e8fe4531f3974fbd350bcdc8c9d25  problem / report kind / checkCommands
approves: 6306f41e01239eabbc5e5b2c60c13c3a5eb18283413cba13fe062889f4865cda  problem / report kind / cites
approves: f4360ca3db009695372cc90e9186668168e3ad4f28e2d93a6d4927ab16928799  problem / report kind / fieldOwner
approves: ecf4d3af13dde6b3aa3fdc85d1f3241304769ed34c2b767c36b7da8e6057381c  problem / report kind / findingClass
approves: 1278faaff50152ea55337b0bd893648e66a0a218e74e04f73a1d643022ee43d8  problem / report kind / findingShape
approves: bef12a2e8ff325ea9c4f910fe5a3d01994064ccb0ebf417e1f47136d777e26dc  problem / report kind / generated
approves: 8efac80d51781685b09b5c0436e3780509bc91feb269d6fba5d71843d119aa3a  problem / report kind / identity
approves: db71228dd09cf7aafa66149b5335a74de56332e4b5e69a5f6fbcf4626bf4e55a  problem / report kind / ledger
approves: cfbc67d6e9cebf91d1fbe53b0ea3d26248461e494ea52fd41b8d3a61db55e4cc  problem / report kind / lint
approves: 019a71f9f1d513c17cdc6d62e596385e5f0db89198916a826b8d9e18074fbf14  problem / report kind / paths
approves: a8161e8780f6b847d3d0481b304da0b7d44abb9dac24b2fe227394b19e28df90  problem / report kind / proof
approves: 2fdfafd04b517f5836fe970d79ac04d2e98965c61daedb672b30a89479ce2620  problem / report kind / protected
approves: 9c6b8afaa465afd13065c333f0043d87133f0a0ee474236ebabbac5ec66cea33  problem / report kind / removal
approves: af0c7589716884617bfed797cc88b518af0884f5d9b91928e9a3721a92c4df34  problem / report kind / ruleShown
approves: a91b14503820baf42edc89c570449649378a0b91b834aafa6a241e304ec7eb0d  problem / report kind / specChange
approves: 226d6e830791561614fafa10e81d59516294dffdefe99c50b6f99dc7e5f9ee67  problem / report kind / stubs
approves: 4a8ce4dc0a41e50cfeb3d3c6fce7364cfb43ed5c07727a8cfd51f8f8b8d52471  problem / report kind / takenNumbers
approves: 90ed6923f39f3e82608a6702d9760a46815ecafdaa6a73911d4f3853a9d31e4b  problem / report kind / unreadable
approves: e6f37c95a97dc7f247f752c61d4881eba3536273e890ff651bca1cc7ef1548a5  problem / report kind / verdict
approves: ed4745e214f576d77923e4214e8f63a37a5b70034fdd7c0bf52faf3ea027012a  problem / report kind / verdictOwner
approves: 7912deeb0321092c39d88d5d219ce34427c3dd7ef1e1d0a9e16304829b1b87ad  problem / review finding class / other

## Consequences
- From now on a new observable name that no unit names fails `npm run models`, unless a later ADR approves it.
- Removing an entry (once a unit names it) needs no approval; each entry is spec work to be done through tickets.

## Context
- The check (`models/completeness/surface.ts`) extracts 421 names from the code with the TypeScript compiler API and matches them to spec units by exact token; 330 are named, 91 are not (stream K1).
- A hand check found 18 of 25 sampled matches substantive, so "named" can still mean only mentioned; the baseline is a floor, not a proof of completeness.

## Alternatives
- Specify all 91 before the check lands: the check would wait weeks while new surface keeps arriving unchecked.
- Land the check as a report only: new unspecified surface would not fail anything.
