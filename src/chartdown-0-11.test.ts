import { describe, expect, it } from "vitest";
import { parseToken } from "./chord.js";
import { parse, playOrder, sectionLength, toJSON, write, WARNING_CODES } from "./index.js";

const bars = (source: string) =>
  parse(source).sections.flatMap((section) => section.rows.flatMap((row) => row.bars));
const codes = (source: string) => parse(source).warnings.map((warning) => warning.code);

describe("ChartDown 0.11: chord marks (spec 6 and 8)", () => {
  it("reads > as an accent and ^ as a stab, in any order after the chord", () => {
    expect(parseToken("4>")).toMatchObject({ root: "4", accent: true, stab: false });
    expect(parseToken("1^")).toMatchObject({ root: "1", stab: true, accent: false });
    expect(parseToken("1^!>~")).toMatchObject({ stab: true, accent: true, fermata: true });
  });

  it("reads the > that closes a hold as the hold, and a second > as an accent", () => {
    expect(parseToken("<1>")).toMatchObject({ hold: true, accent: false });
    expect(parseToken("<1>>")).toMatchObject({ hold: true, accent: true });
    expect(parseToken("'(<5>):2>~")).toMatchObject({
      push: true,
      optional: true,
      hold: true,
      beats: 2,
      accent: true,
      fermata: true,
    });
  });

  it("reads parentheses around a chord as optional, and after a root as part of the quality", () => {
    expect(parseToken("(5)")).toMatchObject({ root: "5", optional: true, quality: "" });
    expect(parseToken("57(b9)")).toMatchObject({ optional: false, quality: "7b9" });
    expect(parseToken("(57(b9))")).toMatchObject({ optional: true, quality: "7b9" });
  });

  it("can't read a quality with a sign outside the list of spec 6", () => {
    for (const token of ["1^7", "1:2/3", "5*", "1;"]) expect(parseToken(token)).toBeUndefined();
    expect(parseToken("1ø7")).toMatchObject({ quality: "m7b5" });
    expect(parseToken("1Δ")).toMatchObject({ quality: "maj7" });
    expect(codes("## A\n1^7 4")).toEqual(["bad-token"]);
  });
});

describe("ChartDown 0.11: %% (spec 7 and 5.4)", () => {
  it("is two bars: the sign with the bar's marks, then the rest of the sign alone", () => {
    const [, , first, second, after] = bars("## A\n1 | 4 | {f} %% {watch me} | 5");
    expect(first).toMatchObject({
      number: 3,
      items: [{ type: "repeat-two", part: 1 }],
      dynamic: "f",
      cues: [{ text: "watch me" }],
    });
    expect(second).toEqual({ number: 4, items: [{ type: "repeat-two", part: 2 }], cues: [] });
    expect(after?.number).toBe(5);
  });

  it("ends a repeat on its second bar, and is written once", () => {
    const source = "## A\n|: 1 | 4 | %% :|\n";
    const last = bars(source).at(-1);
    expect(last).toMatchObject({ number: 4, repeatEnd: { times: 2 } });
    expect(write(toJSON(parse(source)))).toBe(
      "---\nchartdown: 1.0\n---\n\n## A\n" + source.slice(5),
    );
  });

  it("warns when it isn't alone in a full bar, and skips the sign", () => {
    expect(codes("## A\n1 | 4 | 5 %%")).toEqual(["repeat-two-alone"]);
    expect(codes("## A\n[p:2] %% | 1")).toEqual(["repeat-two-alone", "empty-bar"]);
    expect(codes("## A\n1 | 4 | [m:2/4] %%")).toEqual(["repeat-two-alone", "empty-bar"]);
    expect(bars("## A\n1 | 4 | 5 %%")).toHaveLength(3);
  });

  it("warns with fewer than two bars before it in its section, a pickup not counted", () => {
    expect(codes("## A\n1 | %% | 5")).toEqual(["repeat-two-too-early"]);
    expect(codes("## A\n[p:2] 5 | 1 | %%")).toEqual(["repeat-two-too-early"]);
    expect(codes("## A\n1 | 4\n## B\n%%")).toEqual(["repeat-two-too-early"]);
    expect(codes("## A\n1\n4 | %%")).toEqual([]);
  });
});

describe("ChartDown 0.11: braces (spec 9)", () => {
  it("reads feel marks in any case, with dots, spaces or hyphens", () => {
    const feels = bars("## A\n{Half-Time} 1 | {double time} 4 | {normal.time} 5 | 1");
    expect(feels.map((bar) => bar.timeFeel)).toEqual(["half", "double", "normal", undefined]);
    expect(feels.every((bar) => bar.cues.length === 0)).toBe(true);
  });

  it("reads a dynamic with players or passes as theirs; other words stay cues", () => {
    const [first, second] = bars("## A\n|: {2x bass, keys: FF} 1 | {drums: rit} {f} 4 :|");
    expect(first?.roleDynamics).toEqual([{ roles: ["bass", "keys"], passes: [2], dynamic: "ff" }]);
    expect(first?.cues).toEqual([]);
    expect(second?.roleDynamics).toBeUndefined();
    expect(second?.dynamic).toBe("f");
    expect(second?.cues).toEqual([{ roles: ["drums"], passes: [], text: "rit" }]);
  });

  it("warns about a dynamic for one pass outside a repeat, as about a cue", () => {
    expect(codes("## A\n1 {2x: f}")).toEqual(["pass-without-repeat"]);
  });

  it("warns about braces with only signs and adds nothing; empty braces stay silent", () => {
    const chart = parse("## A\n1 {<} {*?} {} | 4 {>5}");
    expect(chart.warnings.map((w) => [w.code, w.values])).toEqual([
      ["reserved-signs", { text: "<" }],
      ["reserved-signs", { text: "*?" }],
    ]);
    const [first, second] = chart.sections[0]!.rows[0]!.bars;
    expect(first?.cues).toEqual([]);
    expect(second?.cues).toEqual([{ roles: ["everyone"], passes: [], text: ">5" }]);
  });
});

describe("ChartDown 0.11: vamps (spec 10)", () => {
  const outro = "## Outro\n> MD 3x keys: Pad.\n|: 4 | 5 | [1] 1 :| vamp\n[2] <1>~\n";

  it("plays as many passes as its endings, cues and notes name, the last ending on the way out", () => {
    const last = bars(outro)[2];
    expect(last?.repeatEnd).toEqual({ times: 3, vamp: true });
    expect(playOrder(parse(outro)).map(({ bar, pass }) => `${bar}.${pass}`)).toEqual([
      "1.1",
      "2.1",
      "3.1",
      "1.2",
      "2.2",
      "3.2",
      "1.3",
      "2.3",
      "4.3",
    ]);
  });

  it("gives its section the length the play order plays", () => {
    expect(sectionLength(parse(outro).sections[0]!)).toEqual({ perPass: 3, times: 3, total: 9 });
  });

  it("plays at least 2 passes, and is written back as :| vamp", () => {
    const source = "## A\n|: 1 | 4 :| VAMP\n";
    expect(bars(source)[1]?.repeatEnd).toEqual({ times: 2, vamp: true });
    expect(write(toJSON(parse(source)))).toBe(
      "---\nchartdown: 1.0\n---\n\n## A\n|: 1 | 4 :| vamp\n",
    );
  });
});

describe("ChartDown 0.11: warning codes", () => {
  it("lists the new codes, so the app can translate them", () => {
    expect(WARNING_CODES).toEqual(
      expect.arrayContaining(["repeat-two-alone", "repeat-two-too-early", "reserved-signs"]),
    );
  });
});
