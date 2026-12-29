'use strict';
const FULL = [
"  sSSSSs   .S    S.     sSSs_sSSs      sSSs  sdSS_SSSSSSbs    sSSs   .S    S.    .S_SSSs    sdSS_SSSSSSbs ",
" d%%%%SP░ .SS░   SS.   d%%SP~YS%%b    d%%SP░ YSSS~S%SSSSSP░  d%%SP░ .SS░   SS.  .SS~SSSSS   YSSS~S%SSSSSP░",
"d%S'░░░░░ S%S░   S%S░ d%S'░░░░░`S%b  d%S'░░░  ░░░░S%S░░░░░░ d%S'░░░ S%S░   S%S░ S%S░░░SSSS   ░░░░S%S░░░░░░",
"S%S░░     S%S░   S%S░ S%S░░     S%S░ S%|░░        S%S░      S%S░░   S%S░   S%S░ S%S░   S%S░      S%S░     ",
"S&S░      S%S░SSSS%S░ S&S░      S&S░ S&S░         S&S░      S&S░    S%S░SSSS%S░ S%S░SSSS%S░      S&S░     ",
"S&S░      S&S░ SSS&S░ S&S░      S&S░ Y&Ss         S&S░      S&S░    S&S░ SSS&S░ S&S░ SSS%S░      S&S░     ",
"S&S░      S&S░  ░S&S░ S&S░      S&S░ `S&&S        S&S░      S&S░    S&S░  ░S&S░ S&S░  ░S&S░      S&S░     ",
"S&S░sSSs  S&S░   S&S░ S&S░      S&S░  ░`S*S       S&S░      S&S░    S&S░   S&S░ S&S░   S&S░      S&S░     ",
"S*b░`S%%░ S*S░   S*S░ S*b░      d*S░    l*S░      S*S░      S*b░    S*S░   S*S░ S*S░   S&S░      S*S░     ",
"S*S░ ░S%░ S*S░   S*S░ S*S.     .S*S░   .S*P░      S*S░      S*S.    S*S░   S*S░ S*S░   S*S░      S*S░     ",
" SS_sSSS░ S*S░   S*S░  SSSbs_sdSSS░░ sSS*S░░      S*S░       SSSbs  S*S░   S*S░ S*S░   S*S░      S*S░     ",
"  Y~YSSY░ SSS░   S*S░   YSSP~YSSY░░  YSS'░░       S*S░        YSSP░ SSS░   S*S░ SSS░   S*S░      S*S░     ",
"   ░░░░░░  ░░░   SP░░    ░░░░░░░░░    ░░░░        SP░░         ░░░░  ░░░   SP░░  ░░░   SP░░      SP░░     ",
"                 Y░░                              Y░░                      Y░░         Y░░       Y░░      ",
"                  ░                                ░                        ░           ░         ░       "
];
const FULL_W = Math.max(...FULL.map(l => [...l].length));

const F4 = {
  G: ['.###', '#...', '#...', '#.##', '#..#', '.###'],
  h: ['#...', '#...', '###.', '#..#', '#..#', '#..#'],
  o: ['....', '....', '.##.', '#..#', '#..#', '.##.'],
  s: ['....', '....', '.###', '#...', '...#', '###.'],
  t: ['.#..', '###.', '.#..', '.#..', '.#..', '..##'],
  C: ['.###', '#...', '#...', '#...', '#...', '.###'],
  a: ['....', '....', '.##.', '...#', '.###', '#.##'],
};
const F3 = {
  G: ['###', '#..', '#..', '#.#', '#.#', '###'],
  h: ['#..', '#..', '###', '#.#', '#.#', '#.#'],
  o: ['...', '...', '###', '#.#', '#.#', '###'],
  s: ['...', '...', '###', '#..', '..#', '###'],
  t: ['.#.', '###', '.#.', '.#.', '.#.', '.##'],
  C: ['###', '#..', '#..', '#..', '#..', '###'],
  a: ['...', '...', '##.', '..#', '###', '###'],
};
const WORD = 'GhostChat';
const DRIPS = [[3, 2], [0, 3], [0, 0], [0, 3], [3, 1], [3, 3], [3, 2], [0, 3], [2, 2]];
const ONE_W = 44, SMALL_W = 35;

function melt(small) {
  const F = small ? F3 : F4, gw = small ? 3 : 4;
  const W = WORD.length * (gw + 1) - 1, H = 6 + 5;
  const px = Array.from({ length: H }, () => new Array(W).fill(0));
  [...WORD].forEach((ch, i) => {
    const x0 = i * (gw + 1);
    F[ch].forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') px[y][x0 + x] = 1; }));
    let [col, len] = DRIPS[i];
    if (!len) return;
    col = Math.min(col, gw - 1);
    while (col > 0 && F[ch][5][col] !== '#') col--;   
    while (col < gw - 1 && F[ch][5][col] !== '#') col++;
    const x = x0 + col;
    const stem = len >= 3 ? len - 1 : len;
    for (let k = 0; k < stem; k++) px[6 + k][x] = 1;
    if (len >= 3) px[6 + stem + 1][x] = 1;                  
  });
  const lines = [];
  for (let r = 0; r < H; r += 2) {
    let l = '';
    for (let x = 0; x < W; x++) l += px[r][x] && px[r + 1] && px[r + 1][x] ? '█' : px[r][x] ? '▀' : px[r + 1] && px[r + 1][x] ? '▄' : ' ';
    lines.push(l.replace(/\s+$/, ''));
  }
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return lines;
}
module.exports = { FULL, FULL_W, ONE_W, SMALL_W, melt };
