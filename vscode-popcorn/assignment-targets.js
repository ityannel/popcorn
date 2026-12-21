"use strict";

// These keywords may be legal words in the grammar, but they are never
// variable binding targets.
const RESERVED_WORDS = new Set([
    "and", "as", "else", "false", "in", "not", "null", "or", "pop", "true", "when"
]);

const IDENTIFIER = "[a-z_][a-zA-Z0-9_]*";

/**
 * Replaces strings and comments with spaces while preserving character
 * positions. That lets the caller use the returned offsets with the original
 * document text.
 */
function maskNonCode(line, state) {
    // `//:` で始まる行の下の、それより深く字下げした行（と空行）は、まとめてコメント。
    // state は、行をまたいで、そのコメントが続いているか（blockIndent）を持ち回る
    if (state && state.blockIndent !== undefined) {
        const indent = line.length - line.trimStart().length;
        if (!line.trim() || indent > state.blockIndent) return " ".repeat(line.length);
        state.blockIndent = undefined;
    }
    const blockOpen = /^(\s*)\/\/:/.exec(line);
    if (blockOpen) {
        if (state) state.blockIndent = blockOpen[1].length;
        return " ".repeat(line.length);
    }
    const characters = line.split("");

    for (let index = 0; index < line.length; index += 1) {
        if (line[index] === "/" && line[index + 1] === "/") {
            for (let commentIndex = index; commentIndex < line.length; commentIndex += 1) {
                characters[commentIndex] = " ";
            }
            break;
        }

        if (line[index] === "`") {
            characters[index] = " ";
            index += 1;
            while (index < line.length) {
                characters[index] = " ";
                if (line[index] === "`") {
                    break;
                }
                index += 1;
            }
            continue;
        }

        if (line[index] === "\"" || line[index] === "'") {
            const quote = line[index];
            characters[index] = " ";
            index += 1;
            while (index < line.length) {
                characters[index] = " ";
                if (line[index] === "\\") {
                    index += 1;
                    if (index < line.length) {
                        characters[index] = " ";
                    }
                } else if (line[index] === quote) {
                    break;
                }
                index += 1;
            }
        }
    }

    return characters.join("");
}

function lastNonWhitespaceIndex(text) {
    for (let index = text.length - 1; index >= 0; index -= 1) {
        if (!/\s/.test(text[index])) {
            return index;
        }
    }
    return -1;
}

// Returns the offset just after the last pipe operator (`>>`, `>?>` or `>!>`)
// before endIndex. The value after `>!>` is a fallback, never a binding, so
// that case returns -1.
function lastPipelineOperatorEnd(text, endIndex) {
    let operatorEnd = -1;
    for (let index = 0; index < endIndex; index += 1) {
        if (text[index] !== ">") continue;
        if (text[index + 1] === ">") {
            operatorEnd = index + 2;
            index += 1;
        } else if ((text[index + 1] === "?" || text[index + 1] === "!") && text[index + 2] === ">") {
            operatorEnd = text[index + 1] === "!" ? -1 : index + 3;
            index += 2;
        }
    }
    return operatorEnd;
}

function isVariableName(name) {
    return !RESERVED_WORDS.has(name);
}

function directTargetOffsets(targetText) {
    // An indexed target (for example, grid[row][column]) still binds grid.
    const directTarget = new RegExp(`^\\s*(${IDENTIFIER})\\s*(?:\\[[^\\]]*\\]\\s*)*$`).exec(targetText);
    if (!directTarget || !isVariableName(directTarget[1])) {
        return [];
    }

    return [{ start: directTarget.index + directTarget[0].indexOf(directTarget[1]), length: directTarget[1].length }];
}

function destructuringTargetOffsets(targetText) {
    const destructuringTarget = new RegExp(`^\\s*\\(\\s*${IDENTIFIER}\\s*(?:,\\s*${IDENTIFIER}\\s*)+\\)\\s*$`);
    if (!destructuringTarget.test(targetText)) {
        return [];
    }

    const offsets = [];
    const identifierPattern = new RegExp(IDENTIFIER, "g");
    for (const match of targetText.matchAll(identifierPattern)) {
        if (isVariableName(match[0])) {
            offsets.push({ start: match.index, length: match[0].length });
        }
    }
    return offsets;
}

/**
 * Finds the final variable binding target in each completed PopCorn pipeline.
 * The returned offsets are absolute offsets in `text`.
 */
function findFinalAssignmentTargetOffsets(text) {
    const offsets = [];
    // Split on LF only so a preceding CR remains part of the line. This keeps
    // offsets correct for both LF and CRLF documents.
    const lines = text.split("\n");
    const state = { inBlockComment: false };
    let lineStartOffset = 0;

    for (const line of lines) {
        const code = maskNonCode(line, state);
        const terminatorIndex = lastNonWhitespaceIndex(code);

        // A binding target is only final when it ends a completed pipeline.
        if (terminatorIndex !== -1 && code[terminatorIndex] === ".") {
            const operatorEnd = lastPipelineOperatorEnd(code, terminatorIndex);
            if (operatorEnd !== -1) {
                const targetStart = operatorEnd;
                const targetText = code.slice(targetStart, terminatorIndex);
                const targetOffsets = [
                    ...directTargetOffsets(targetText),
                    ...destructuringTargetOffsets(targetText)
                ];

                for (const target of targetOffsets) {
                    offsets.push({
                        start: lineStartOffset + targetStart + target.start,
                        length: target.length
                    });
                }
            }
        }

        // split() discards a newline; add it back for the next line's offsets.
        lineStartOffset += line.length + 1;
    }

    return offsets;
}

module.exports = { findFinalAssignmentTargetOffsets, maskNonCode };
// `:` のブロックで書いたテキストも、解析できるようにする（layout-view.js）
module.exports = require("./layout-view").wrapExports(module.exports, ["findFinalAssignmentTargetOffsets"]);
