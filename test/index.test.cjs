const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

test('the SDK uses its own native binary and keeps unresolved flags and all tied teams', async t => {
    const input = await fs.mkdtemp(path.join(os.tmpdir(), 'replay-sdk-fixture-'));
    t.after(() => fs.rm(input, { recursive: true }));
    const only = path.join(input, 'first.replay');
    const latest = path.join(input, 'latest.replay');
    await fs.writeFile(only, 'fixture input');
    await fs.utimes(only, 1000, 1000);
    await fs.writeFile(latest, 'fixture input');
    const players = [1, 2, 3, 4, 5, 6].map(Id => ({
        Id, TeamIndex: Id === 4 ? null : Id === 6 ? 2 : Id, EpicId: Id === 5 ? null : String(Id).repeat(32),
        BotId: Id === 5 ? 'fixture-bot' : null, PlayerName: Id === 2 || Id === 3 ? 'Same' : 'Fixture ' + Id,
        Placement: Id === 1 ? 1 : Id < 4 || Id === 6 ? 2 : null, IsBot: Id === 5,
        IsUsingAnonymousMode: Id === 2 ? null : false, IsUsingStreamerMode: Id === 2 ? null : true,
        HasThankedBusDriver: Id === 2 ? null : true, Kills: Id === 2 ? 3 : 0, TeamKills: 0, DeathTimeDouble: Id * 60,
    }));
    delete players[2].IsUsingAnonymousMode;
    delete players[2].IsUsingStreamerMode;
    delete players[2].HasThankedBusDriver;
    const native = { GameData: { GameSessionId: 'tied-placements', TeamSize: 2, MatchEndTime: 360 }, PlayerData: players, KillFeed: [] };
    const configured = process.env.INIT_CWD;
    process.env.INIT_CWD = input;
    t.after(() => { if (configured === undefined) delete process.env.INIT_CWD; else process.env.INIT_CWD = configured; });
    const executed = [];
    t.mock.method(require('node:child_process'), 'execFile', (binary, args, _options, reply) => {
        executed.push([binary, args[0]]);
        reply(null, JSON.stringify(native), '');
    });
    const modulePath = process.env.FORTNITE_ANALYSIS_TEST_PACKAGE || require.resolve('..');
    const { ReplayAnalysis, calculateScore, mergeScores, sortScores } = require(modulePath);
    assert.equal(typeof ReplayAnalysis, 'function');
    const result = await ReplayAnalysis(input, { bot: true });
    const platform = process.platform === 'win32' ? 'win-x64' : 'linux-x64';
    assert.deepEqual(executed[0], [path.join(path.dirname(modulePath), 'CSproj', 'bin', 'Release', 'net10.0', platform,
        'publish', process.platform === 'win32' ? 'FortniteReplayAnalysis.exe' : 'FortniteReplayAnalysis'), latest]);
    for (const mode of ['raw', 'generated', 'hybrid']) {
        const { placement, teams } = result.processedPlacementInfo[mode];
        const expected = {};
        for (const team of teams) {
            if (team.placement != null) (expected[team.placement] ??= []).push(...team.players.map(player => player.epicName));
        }
        assert.deepEqual(placement, expected, mode);
        assert(teams.some(team => team.teamIndex === null), mode);
        const values = result.processedPlayerInfo[mode];
        const missing = values.find(player => player.playerId === 3);
        const explicitNull = values.find(player => player.playerId === 2);
        const present = values.find(player => player.playerId === 1);
        const serializedMissing = JSON.parse(JSON.stringify(missing));
        const serializedNull = JSON.parse(JSON.stringify(explicitNull));
        for (const [key, value] of Object.entries({
            IsUsingAnonymousMode: false, IsUsingStreamerMode: true, HasThankedBusDriver: true,
        })) {
            assert.equal(Object.hasOwn(missing, key), true);
            assert.equal(missing[key], undefined);
            assert.equal(Object.hasOwn(serializedMissing, key), false);
            assert.equal(explicitNull[key], null);
            assert.equal(serializedNull[key], null);
            assert.equal(present[key], value);
        }
        const bot = values.find(player => player.IsBot);
        assert.equal(bot.fallbackPlacement, undefined);
        assert.equal(bot.Placement, mode === 'hybrid' ? undefined : null);
    }
    assert.deepEqual(result.rawPlayerData, native.PlayerData);
    assert.deepEqual(result.processedPlacementInfo.raw.placement[2], ['Same', 'Fixture 6', 'Same']);
    assert.deepEqual(result.processedPlacementInfo.hybrid.placement[2], ['Same', 'Fixture 6', 'Same']);
    assert.deepEqual(result.processedPlacementInfo.generated.placement[2], ['Same', 'Fixture 6']);
    assert.deepEqual(result.processedPlacementInfo.generated.placement[3], ['Same']);

    const history = path.join(input, 'saved-analysis.json');
    await fs.writeFile(history, JSON.stringify(result.processedPlayerInfo.raw));
    const points = { 1: 10, 2: 5 };
    const expected = [
        [1, 10, ['Fixture 1']], [2, 8, ['Same', 'Fixture 6']], [3, 5, ['Same']],
        [5, 0, ['Fixture 5']], [null, 0, ['Fixture 4']],
    ];
    const scores = await calculateScore({ matchData: history, points });
    const summarize = rows => rows.map(row => [row.partyNumber, row.partyScore, row.partyMemberList]);
    assert.deepEqual(summarize(scores), expected);
    assert.deepEqual(summarize(await calculateScore({ matchData: result.processedPlayerInfo.hybrid, points })), expected);
    assert.deepEqual(summarize(await calculateScore({ matchData: result.processedPlayerInfo.generated, points })), [
        expected[0], expected[1], expected[3], [3, 0, ['Same']], expected[4],
    ]);
    const merged = sortScores(mergeScores([scores]));
    assert.deepEqual(merged.slice(0, 3).map(row => [row.partyScore, row.partyMemberList]), [
        [10, ['Fixture 1']], [8, ['Same', 'Fixture 6']], [5, ['Same']],
    ]);
    assert.equal((await ReplayAnalysis(only)).processedPlayerInfo.raw.some(player => player.IsBot), false);
    await assert.rejects(ReplayAnalysis(path.join(input, 'missing.replay')), /Failed to access path/);
    const empty = path.join(input, 'empty');
    await fs.mkdir(empty);
    await assert.rejects(ReplayAnalysis(empty), /No \.replay files found/);
});
