---
id: PROP-125
type: proposal
title: spec installs from the shared happyface marketplace as spec@happyface and follows every push
status: done
stage: null
touches: [INS-014, INS-014/S2, INS-014/R1, INS-014/S7, INS-014/S15, INS-014/S34, INS-014/S35, INS-014/R5, INS-014/R15, INS-017, INS-003, INS-003/S9, INS-003/S12, INS-003/S14, INS-001, INS-013, install.PluginPackage, install.PluginPackage.manifest, install.ClaudeSettings]
violates: []
depends_on: []
changed: [INS-001/S23, INS-003, INS-003/R1, INS-003/R2, INS-003/R6, INS-003/R7, INS-003/S9, INS-003/S12, INS-003/S14, INS-003/S16, INS-003/S22, INS-003/S25, INS-003/S26, INS-003/S27, INS-003/S28, INS-003/S29, INS-013/R3, INS-013/S9, INS-013/S35, INS-014, INS-014/R1, INS-014/R5, INS-014/R15, INS-014/S2, INS-014/S7, INS-014/S14, INS-014/S15, INS-014/S34, INS-014/S35, INS-014/S36, INS-019, INS-019/R1, INS-019/R2, INS-019/S1, INS-019/S2, INS-019/S3, INS-019/S4, INV-018, install.ClaudeSettings, install.ClaudeSettings.enabledPlugins, install.ClaudeSettings.extraKnownMarketplaces, install.KnownMarketplace, install.KnownMarketplace.source, install.MarketplaceSource, install.MarketplaceSource.repo, install.MarketplaceSource.source, install.PluginPackage, install.PluginPackage.manifest, install.PluginPackage.marketplace]
questions: []
---
The person wants one marketplace that happyface owns, listing every happyface plugin (spec, the Flutter skills, /decide, more later), so people add it once and receive updates automatically when a session starts. That marketplace is a separate repository, happyfacedev/happyface-plugins, marketplace name "happyface", owner "happyface". It lists spec as a git-subdir source: url happyfacedev/spec, path plugin. This replaces PROP-124, which registered spec's own marketplace.

Claude Code facts, verified 2026-11-22 against code.claude.com/docs/en/plugins/host-marketplace (Keep users up to date, Release a new version, Turn on auto-update) and code.claude.com/docs/en/plugins/org (Require plugins per repository, Set update policy): an installed user gets a new copy only when the plugin's computed version changes; with no version in plugin.json or the marketplace entry, the version follows the git commit. A repository's .claude/settings.json `extraKnownMarketplaces` registers a marketplace once the person trusts the folder. Background auto-update is off for third-party marketplaces by default and only the person (/plugin > Marketplaces) or managed settings (autoUpdate) turn it on. The install ID is <plugin>@<marketplace name>.

What changes:

1. Plugin ID. spec's plugin ID becomes spec@happyface. The old ID spec@spec is still recognised during the transition.
   - init and upgrade enable spec@happyface (true) in .claude/settings.json `enabledPlugins` when neither spec@happyface nor spec@spec is there.
   - An existing spec@spec: true is replaced by spec@happyface: true (migration); every other enabledPlugins key is kept.
   - An explicit false for either ID means disabled and stays so: spec@spec: false becomes spec@happyface: false, and a spec@happyface: false is never changed (INS-003/S14 keeps its meaning).
   - This repository's own .claude/settings.json keeps the plugin disabled for itself so plugin hooks do not run twice beside its project hooks (INS-014/S15): it holds spec@happyface: false.
   - Setup's and upgrade's plugin registry selector (INS-014/S7, S34, S35, R5, R15) reads installed_plugins.json entries for spec@happyface, falling back to spec@spec when there is no eligible spec@happyface entry; scope and lastUpdated ordering are unchanged.
2. Marketplace registration. init and upgrade add `extraKnownMarketplaces.happyface` = { "source": { "source": "github", "repo": "happyfacedev/happyface-plugins" } } when no `happyface` key exists; an existing `happyface` entry, whatever it holds, and every other marketplace are kept. A present but non-object `extraKnownMarketplaces` leaves the settings file unchanged with a note, as a non-object enabledPlugins does today. No `autoUpdate` key is written. A second run adds nothing (INS-003/S12).
3. No version. plugin/.claude-plugin/plugin.json has name and description and no version. package.json's version and `spec --version` are unchanged.
4. This repository no longer publishes a marketplace: the build stops writing .claude-plugin/marketplace.json and the file is removed, so spec is listed only in the happyface marketplace and cannot be installed twice under two IDs.
5. Instructions. The setup skill, README.md and docs/WORKFLOW.md say: add the marketplace with `/plugin marketplace add happyfacedev/happyface-plugins`, install with `/plugin install spec@happyface` (or `claude plugin install spec@happyface --scope project` after trusting a project that registers it), turn on auto-update once under /plugin > Marketplaces > happyface (or ask an admin to set autoUpdate in managed settings), and for these private repositories store git credentials (`gh auth login`, `gh auth setup-git`).

Must still hold: plugin hooks, skills and the pinned-CLI deferral (INS-014/S3-S6, S8) are unchanged; every other settings key is kept (INS-003/R1).
