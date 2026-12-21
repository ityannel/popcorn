"use strict";

const assert = require("assert");
const {
    analyzeDocument,
    findBlockRanges,
    findPipelineAtOffset,
    findPropertyDefinitions,
    findPropertyReferences,
    findUpdatePropertyOffsets,
    findVariableDefinitions,
    findVariableReferences,
    formatDocument,
    implicitContextAtOffset,
    implicitValueAtOffset,
    isImplicitMarkerAtOffset,
    inferVariableType,
    tokenAtOffset,
    typeFlowSummary
} = require("./language-features");

const source = [
    "1 >> value.",
    "value >> Display.",
    "[1, 2] >> Map as item:",
    "  item >> Display.",
    "",
    "unknown >> Display",
    "@ >> Display."
].join("\n");

assert.strictEqual(findVariableDefinitions(source, "value").length, 1);
assert.strictEqual(findVariableReferences(source, "value").length, 2);
assert.deepStrictEqual(findBlockRanges(source).map(block => [block.kind, block.name, block.startLine, block.endLine]), [
    ["stream", "Map", 2, 5]
]);

const pipeline = findPipelineAtOffset(source, source.indexOf(">>") + 1);
assert.strictEqual(pipeline.inputType, "数値");
assert.strictEqual(pipeline.target, "value");
assert.strictEqual(pipeline.stage, "value.");
assert.strictEqual(typeFlowSummary(pipeline.typeFlow), "入力（数値） → 最終代入先: value");

const multiLineInput = ["[", "    1,", "    2", "] >> users."].join("\n");
const multiLinePipeline = findPipelineAtOffset(multiLineInput, multiLineInput.indexOf(">>") + 1);
assert.strictEqual(multiLineInput.slice(multiLinePipeline.start, multiLinePipeline.end), multiLineInput);
assert.strictEqual(multiLinePipeline.inputType, "配列");

const streamPipelineSource = [
    "users >> Map as user:",
    "    user >> Update:",
    "        @",
    ">> Display >> instant."
].join("\n");
const streamPipeline = findPipelineAtOffset(streamPipelineSource, streamPipelineSource.indexOf(">>") + 1);
assert.strictEqual(streamPipelineSource.slice(streamPipeline.start, streamPipeline.end), streamPipelineSource);
const streamOutputPipeline = findPipelineAtOffset(streamPipelineSource, streamPipelineSource.lastIndexOf(">>") + 1);
assert.strictEqual(
    typeFlowSummary(streamOutputPipeline.typeFlow),
    "入力（配列） → Display（配列） → 最終代入先: instant"
);

const kinds = analyzeDocument(source).map(diagnostic => diagnostic.kind);
assert.ok(kinds.includes("undefined-variable"));
assert.ok(kinds.includes("missing-terminator"));
assert.ok(kinds.includes("implicit-variable-scope"));

const caseCollisionDiagnostics = analyzeDocument("1 >> map.");
assert.ok(caseCollisionDiagnostics.some(diagnostic =>
    diagnostic.kind === "standard-name-case-collision"
));

const updateSource = [
    "users >> Map as user:",
    "    user >> Update:",
    '        "hidden" >> @::password.',
    ">> instant."
].join("\n");
const updateDiagnostics = analyzeDocument(updateSource);
assert.ok(!updateDiagnostics.some(diagnostic =>
    diagnostic.kind === "undefined-variable" && ["user", "password"].includes(updateSource.slice(diagnostic.start, diagnostic.start + diagnostic.length))
));

const updateKeysSource = [
    '[{"name": "alice", "password": "hash"}] >> users.',
    "users >> Map as user:",
    "    user >> Update:",
    "        @::name >> Uppercase >> @::name.",
    "        false >> @::is_admin.",
    '        "hidden" >> @::password.',
    ">> Display."
].join("\n");
const updateProperties = findUpdatePropertyOffsets(updateKeysSource);
assert.strictEqual(updateProperties.find(property => property.name === "name").isNew, false);
assert.strictEqual(updateProperties.find(property => property.name === "is_admin").isNew, true);
assert.strictEqual(updateProperties.find(property => property.name === "password").isNew, false);
assert.strictEqual(findVariableDefinitions(updateKeysSource, "user").length, 1);
assert.strictEqual(inferVariableType(updateKeysSource, "user"), "ストリーム要素");
assert.strictEqual(findPropertyDefinitions(updateKeysSource, "password").length, 1);
assert.strictEqual(findPropertyReferences(updateKeysSource, "password").length, 2);
assert.deepStrictEqual(
    implicitContextAtOffset(updateKeysSource, updateKeysSource.indexOf("::is_admin") + 3),
    { stream: "Update", parameters: [], value: "@" }
);

// Destructuring alias in Reduce, pop function params, and labeled Fork should not flag undefined variables
const reduceForkAndPop = [
    "(a, b) >> pop AddTwo:",
    "    a + b.",
    "",
    "[1, 2, 3] >> Reduce(0) as (acc, item):",
    "    acc + item.",
    ">> total.",
    "[1, 2, 3] >> Fork as values:",
    "    sum: values >> Sum.",
    "    max: values >> Max.",
    ">> stats.",
    "total >> Display.",
    "stats >> Display."
].join("\n");
const reduceForkUndefined = analyzeDocument(reduceForkAndPop).filter(d => d.kind === "undefined-variable");
assert.deepStrictEqual(reduceForkUndefined, []);

// `as (x)` (one name in parentheses) is the same as `as x`
const singleParenAlias = [
    "2 >> Loop as (x):",
    "    x >> Break when x > 10.",
    "    x * 2.",
    ">> big.",
    "[1, 2] >> Map as (n) (n + 1) >> more.",
    "big >> Display.",
    "more >> Display."
].join("\n");
assert.deepStrictEqual(analyzeDocument(singleParenAlias).filter(d => d.kind === "undefined-variable"), []);

const explicitImplicitSource = ["users >> Map as user:", "    @::name >> Display."].join("\n");
assert.ok(isImplicitMarkerAtOffset(explicitImplicitSource, explicitImplicitSource.indexOf("@")));
const valueImplicitSource = "false >> @::is_admin.";
assert.deepStrictEqual(
    implicitValueAtOffset(valueImplicitSource, valueImplicitSource.indexOf("@")),
    { expression: "false", type: "真偽値" }
);

const pipelineProblemKinds = analyzeDocument([
    "true >> Num.",
    "1 >> .",
    "value >> Display."
].join("\n")).map(diagnostic => diagnostic.kind);
assert.ok(pipelineProblemKinds.includes("pipeline-type-mismatch"));
assert.ok(pipelineProblemKinds.includes("empty-pipeline-stage"));

const updateTypoDiagnostics = analyzeDocument([
    '[{"name": "alice", "score1": 10, "score2": 20}] >> users.',
    "users >> Map as user:",
    "    user >> Update:",
    '        "ALICE" >> @::neme.',
    "        30 >> @::score3.",
    ">> Display."
].join("\n"));
const keyTypoWarnings = updateTypoDiagnostics.filter(item => item.kind === "likely-update-key-typo");
assert.strictEqual(keyTypoWarnings.length, 1);
assert.ok(keyTypoWarnings[0].message.includes("neme"));
assert.ok(keyTypoWarnings[0].message.includes("name"));
const ignoredUpdateTypoDiagnostics = analyzeDocument([
    '[{"name": "alice"}] >> users.',
    "users >> Map as user:",
    "    user >> Update:",
    '        "ALICE" >> @::neme. // popcorn-ignore: likely-update-key-typo',
    ">> Display."
].join("\n"));
assert.ok(!ignoredUpdateTypoDiagnostics.some(item => item.kind === "likely-update-key-typo"));

const stringPipeline = '"password" >> Display.';
assert.ok(!analyzeDocument(stringPipeline).some(diagnostic => diagnostic.kind === "empty-pipeline-input"));
assert.strictEqual(tokenAtOffset(stringPipeline, stringPipeline.indexOf("password") + 1), undefined);
assert.strictEqual(
    findPipelineAtOffset(stringPipeline, stringPipeline.indexOf(">>") + 1).inputType,
    "文字列"
);

// Last statement inside a block may omit the trailing '.'
const omittedDotInBlock = [
    "[1, 2] >> Map as item:",
    "    item >> Str",
    ">> labels.",
    "labels >> Display."
].join("\n");
assert.ok(!analyzeDocument(omittedDotInBlock).some(d => d.kind === "missing-terminator"));

assert.strictEqual(formatDocument("1>>value.\n[1]>>Map as item:\n  item>>Display.\n>>items."), [
    "1 >> value.",
    "[1] >> Map as item:",
    "    item >> Display.",
    ">> items."
].join("\n"));

console.log("Language feature tests passed.");

// `@` in auxiliary arguments (including process parameters) is the piped value, not a misuse
const processParameter = [
    "(xs, Keep) >> pop MyFilter:",
    "    xs >> Filter Keep.",
    "",
    "[1, 2] >> MyFilter(@ > 1) >> r.",
    "r >> Display."
].join("\n");
assert.deepStrictEqual(
    analyzeDocument(processParameter).filter(d => d.kind === "implicit-variable-scope"),
    []
);
assert.strictEqual(
    analyzeDocument("1 >> x.\n(@ + 1) >> y.\ny >> Display.").filter(d => d.kind === "implicit-variable-scope").length,
    1,
    "a bare @ outside a call is still reported"
);

// ユーザー関数: 省略できる引数・[rest]・ブロック引数・説明のコメント
{
    const features = require("./language-features");
    const text = [
        "// 小数を digits 桁に丸める",
        "(x, 0 >> digits) >> pop RoundTo:",
        "    x >> Round(digits)",
        "(first, [rest]) >> pop Total:",
        "    first + (rest >> Sum)",
        "(xs, (xs >> Length) >> n, @ >> Key) >> pop Firsts:",
        "    xs >> Take(n) >> Sort Key",
        "(xs, Keep) >> pop MyFilter:",
        "    xs >> Filter Keep",
        "[1, 2, 3] >> MyFilter as item:",
        "    item > 1",
        ">> big.",
        "[1, 2] >> MyFilter:",
        "    @ > 1",
        ">> big2.",
        "big >> Display.",
        "big2 >> Display."
    ].join("\n");
    const definitions = features.findFunctionDefinitions(text);
    const roundTo = definitions.find(definition => definition.name === "RoundTo");
    assert.strictEqual(roundTo.doc, "小数を digits 桁に丸める");
    assert.deepStrictEqual(roundTo.params.map(param => param.name), ["x", "digits"]);
    assert.strictEqual(roundTo.params[1].default, "0");
    const total = definitions.find(definition => definition.name === "Total");
    assert.strictEqual(total.params[1].rest, true);
    const firsts = definitions.find(definition => definition.name === "Firsts");
    assert.deepStrictEqual(firsts.params.map(param => [param.name, param.process]), [["xs", false], ["n", false], ["Key", true]]);
    assert.deepStrictEqual(features.analyzeDocument(text), []);
}

// `//:` の下の字下げしたコメントは、解析の対象にしない（行の位置は保つ）
{
    const { maskNonCode } = require("./assignment-targets");
    const state = {};
    const lines = ["//: 説明", "    x >> Undefined.", "", "    \"{name}\"", "1 >> a."];
    const masked = lines.map(line => maskNonCode(line, state));
    assert.deepStrictEqual(masked.map(line => line.trim()), ["", "", "", "", "1 >> a."]);
    assert.deepStrictEqual(masked.map(line => line.length), lines.map(line => line.length));
    const text = [
        "//:",
        "    \"{name}\" >> pop Hidden:",
        "    @ >> Display.",
        "1 >> a.",
        "a >> Display.",
        "x. //: 行の途中はただの行コメント"
    ].join("\n");
    const messages = analyzeDocument(text).map(diagnostic => diagnostic.message).join("\n");
    assert.ok(!/name|Hidden|@/.test(messages), messages);
    assert.deepStrictEqual(require("./language-features").findFunctionDefinitions(text), []);
    console.log("Indented block comment tests passed.");
}
