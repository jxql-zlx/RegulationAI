export function summarize(records, expected) {
  if (!Array.isArray(records) || records.length !== expected) throw new Error('模拟结果局数与请求不匹配。');
  const rows = {};
  for (const record of records) {
    if (record.errors || typeof record.victory !== 'boolean' || !Number.isFinite(record.roundsPassed)
        || !Number.isFinite(record.bossRound)) {
      throw new Error(`种子 ${record.seed} 模拟失败 ${JSON.stringify(record.errors ?? record)}`);
    }
    const row = rows[record.config] ??= { games: 0, wins: 0, boss: 0, rounds: 0 };
    row.games++;
    row.wins += Number(record.victory);
    row.boss += Number(record.roundsPassed >= record.bossRound - 1);
    row.rounds += record.roundsPassed;
  }
  for (const row of Object.values(rows)) row.meanRounds = Number((row.rounds / row.games).toFixed(2));
  return rows;
}

export function chooseProfile(candidates, level) {
  return Object.entries(candidates).sort(([, a], [, b]) => {
    const x = a[`solo:mode_single_${level}`];
    const y = b[`solo:mode_single_${level}`];
    return y.wins - x.wins || y.boss - x.boss || y.rounds - x.rounds;
  })[0][0];
}
