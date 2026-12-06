import { ReplayAnalysis, type PlacementTeam, type ProcessedPlayerInfo } from 'fortnite-replay-analysis';

export async function readReplay(file: string) {
    const result = await ReplayAnalysis(file, { bot: true, sort: false });
    const player: ProcessedPlayerInfo = result.processedPlayerInfo.hybrid[0];
    const team: PlacementTeam = result.processedPlacementInfo.hybrid.teams[0];
    const placement: number | null | undefined = player.Placement;
    const estimated: number | null | undefined = player.fallbackPlacement;
    const index: number | null = team.teamIndex;
    const anonymous: boolean | null | undefined = player.IsUsingAnonymousMode;
    const streamer: boolean | null | undefined = player.IsUsingStreamerMode;
    const thanked: boolean | null | undefined = player.HasThankedBusDriver;
    // @ts-expect-error Participant flags preserve missing and explicit-null values.
    const requiredFlag: boolean = player.HasThankedBusDriver;
    // @ts-expect-error A participant can have an unresolved team.
    const requiredIndex: number = team.teamIndex;
    return { placement, estimated, index, anonymous, streamer, thanked, requiredFlag, requiredIndex };
}
