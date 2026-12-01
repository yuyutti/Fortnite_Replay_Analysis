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
    const players = [1, 2, 3, 4, 5].map(Id => ({
        Id, TeamIndex: Id === 4 ? null : Id, EpicId: Id === 5 ? null : String(Id).repeat(32),
        BotId: Id === 5 ? 'fixture-bot' : null, PlayerName: Id === 2 || Id === 3 ? 'Same' : 'Fixture ' + Id,
        Placement: Id === 1 ? 1 : Id < 4 ? 2 : null, IsBot: Id === 5,
        IsUsingAnonymousMode: Id === 2 ? null : false, IsUsingStreamerMode: true,
        HasThankedBusDriver: Id === 2 ? null : true, Kills: 0, TeamKills: 0, DeathTimeDouble: Id * 60,
    }));
    delete players[2].IsUsingStreamerMode;
    delete players[2].HasThankedBusDriver;
    const native = { GameData: { TeamSize: 1, MatchEndTime: 300 }, PlayerData: players, KillFeed: [] };
    const configured = process.env.INIT_CWD;
    process.env.INIT_CWD = input;
    t.after(() => { if (configured === undefined) delete process.env.INIT_CWD; else process.env.INIT_CWD = configured; });
    const executed = [];
    t.mock.method(require('node:child_process'), 'execFile', (binary, args, _options, reply) => {
        executed.push([binary, args[0]]);
        reply(null, JSON.stringify(native), '');
    });
    const { ReplayAnalysis } = require('..');
    assert.equal(typeof ReplayAnalysis, 'function');
    const result = await ReplayAnalysis(input, { bot: true });
    const platform = process.platform === 'win32' ? 'win-x64' : 'linux-x64';
    assert.deepEqual(executed[0], [path.join(__dirname, '..', 'CSproj', 'bin', 'Release', 'net10.0', platform,
        'publish', process.platform === 'win32' ? 'FortniteReplayAnalysis.exe' : 'FortniteReplayAnalysis'), latest]);
    for (const mode of ['raw', 'generated', 'hybrid']) {
        const { placement, teams } = result.processedPlacementInfo[mode];
        const expected = {};
        for (const team of teams) {
            if (team.placement != null) (expected[team.placement] ??= []).push(...team.players.map(player => player.epicName));
        }
        assert.deepEqual(placement, expected, mode);
        assert(teams.some(team => team.teamIndex === null), mode);
        const missing = result.processedPlayerInfo[mode].find(player => player.playerId === 3);
        assert(Object.hasOwn(missing, 'IsUsingStreamerMode'));
        assert.equal(missing.IsUsingStreamerMode, undefined);
        assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(missing)), 'IsUsingStreamerMode'), false);
        assert.equal(result.processedPlayerInfo[mode].find(player => player.playerId === 2).HasThankedBusDriver, null);
    }
    assert.deepEqual(result.processedPlacementInfo.raw.placement[2], ['Same', 'Same']);
    assert.equal(result.processedPlayerInfo.hybrid.find(player => player.IsBot).fallbackPlacement, undefined);
    assert.equal((await ReplayAnalysis(only)).processedPlayerInfo.raw.some(player => player.IsBot), false);
    await assert.rejects(ReplayAnalysis(path.join(input, 'missing.replay')), /Failed to access path/);
    const empty = path.join(input, 'empty');
    await fs.mkdir(empty);
    await assert.rejects(ReplayAnalysis(empty), /No \.replay files found/);
});
