const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const sessionId = "11112222333344445555666677778888";
const native = {
    GameData: { GameSessionId: sessionId, TeamSize: 1, WinningTeam: 7, MatchEndTime: 300 },
    PlayerData: [
        { Id: 2, TeamIndex: 8, EpicId: "2".repeat(32), BotId: null, PlayerName: "P2", Placement: 2,
            IsBot: false, DeathTimeDouble: 200, Kills: 0, TeamKills: 0 },
        { Id: 1, TeamIndex: 7, EpicId: "1".repeat(32), BotId: null, PlayerName: "P1", Placement: null,
            IsBot: false, DeathTimeDouble: null, Kills: 1, TeamKills: 1 },
        { Id: 3, TeamIndex: 9, EpicId: null, BotId: "fixture-bot", PlayerName: "B", Placement: null,
            IsBot: true, DeathTimeDouble: 120, Kills: 0, TeamKills: 0 },
    ],
    KillFeed: [{ PlayerId: 2, PlayerIsBot: false, IsDowned: false, IsRevived: false, DeathTags: [] }],
};

test("ReplayAnalysis preserves all three placement modes and recovers after native process or output errors", async t => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), "replay-sdk-contract-"));
    const input = path.join(folder, "synthetic-input.replay");
    t.after(async () => {
        await fs.rm(input, { force: true });
        await fs.rmdir(folder);
    });
    await fs.writeFile(input, "Synthetic input for the mocked process boundary", { flag: "wx" });
    const stdout = JSON.stringify(native);
    let next = [null, stdout];
    const processCalls = t.mock.method(require("node:child_process"), "execFile", (_binary, args, _options, callback) => {
        assert.deepEqual(args, [input]);
        const [error, output] = next;
        queueMicrotask(() => callback(error, output, ""));
    });
    const modulePath = process.env.FORTNITE_ANALYSIS_TEST_PACKAGE || require.resolve("..");
    const { ReplayAnalysis } = require(modulePath);
    t.after(() => { delete require.cache[modulePath]; });

    await t.test("defaults filter bots and resolve the recorded winner without modifying the raw result", async () => {
        const result = await ReplayAnalysis(input);
        const placements = Object.fromEntries(Object.entries(result.processedPlayerInfo).map(([mode, players]) => [mode,
            players.map(player => [player.playerId, player.Placement, player.matchName]),
        ]));
        assert.deepEqual(placements, {
            raw: [[1, null, sessionId], [2, 2, sessionId]],
            generated: [[1, 1, sessionId], [2, 2, sessionId]],
            hybrid: [[1, 1, sessionId], [2, 2, sessionId]],
        });
        assert.deepEqual(result.rawReplayData, native);
        assert.deepEqual(result.rawPlayerData, native.PlayerData);
        for (const [mode, expected] of Object.entries({
            raw: [[8, 2, "P2"], [7, null, "P1"]],
            generated: [[7, 1, "P1"], [8, 2, "P2"]],
            hybrid: [[7, 1, "P1"], [8, 2, "P2"]],
        })) {
            const { placement, teams } = result.processedPlacementInfo[mode];
            assert.deepEqual(teams.map(team => [team.teamIndex, team.placement, team.players[0].epicName]), expected);
            assert.deepEqual(placement, mode === "raw" ? { 2: ["P2"] } : { 1: ["P1"], 2: ["P2"] });
        }
    });

    await t.test("keeping bots and disabling player sorting preserves the native input order", async () => {
        const result = await ReplayAnalysis(input, { bot: true, sort: false });
        for (const [mode, players] of Object.entries(result.processedPlayerInfo)) {
            assert.deepEqual(players.map(player => player.playerId), [2, 1, 3], mode);
            assert.equal(players[2].IsBot, true);
            assert.equal(players[2].BotId, "fixture-bot");
            const team = result.processedPlacementInfo[mode].teams.find(item => item.teamIndex === 9);
            assert.deepEqual(team, { teamIndex: 9, placement: null, players: [{ epicId: null, botId: "fixture-bot", epicName: "B" }] });
        }
        assert.deepEqual(result.rawPlayerData.map(player => player.Id), [2, 1, 3]);
    });

    for (const scenario of [
        { label: "native exit failure", reply: [new Error("synthetic exit")], expected: /Execution error: synthetic exit/ },
        { label: "invalid JSON", reply: [null, "synthetic non-JSON output"], expected: /JSON parse error:/ },
        { label: "invalid player data", reply: [null, JSON.stringify({ ...native, PlayerData: {} })], expected: /playerData is not an array/ },
    ]) {
        await t.test(scenario.label + " is rejected and the next call still works", async () => {
            next = scenario.reply;
            await assert.rejects(ReplayAnalysis(input), scenario.expected);
            next = [null, stdout];
            const result = await ReplayAnalysis(input);
            assert.deepEqual(result.processedPlacementInfo.hybrid.placement, { 1: ["P1"], 2: ["P2"] });
            assert.equal(result.rawReplayData.GameData.GameSessionId, sessionId);
        });
    }
    assert.equal(processCalls.mock.callCount(), 8);
});
