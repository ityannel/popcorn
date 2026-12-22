((root, factory) => {
  const formatter = factory();
  if (typeof module === "object" && module.exports) module.exports = formatter;
  else root.PopCornFormatter = formatter;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  "use strict";

  function maskNonCode(line) {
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
          if (line[index] === "`") break;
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
            if (index < line.length) characters[index] = " ";
          } else if (line[index] === quote) {
            break;
          }
          index += 1;
        }
      }
    }

    return characters.join("");
  }

  function normalizePipelineSpacing(line, code) {
    let result = "";
    let index = 0;
    while (index < line.length) {
      const match = /^(>[?!]?>)/.exec(code.slice(index));
      if (match) {
        result = result.replace(/[ \t]+$/, "");
        result += ` ${match[1]} `;
        index += match[1].length;
        while (index < line.length && /[ \t]/.test(line[index])) index += 1;
      } else {
        result += line[index];
        index += 1;
      }
    }
    return result.trim();
  }

  function isBlockColon(code, index, innermostBracket) {
    if (innermostBracket === "{" || innermostBracket === "[") return false;
    if (code[index + 1] === ":" || code[index - 1] === ":") return false;
    const label = /^\s*([a-z_][a-zA-Z0-9_]*)\s*:/.exec(code);
    return !(label && label[0].length - 1 === index && !/^(when|else)$/.test(label[1]));
  }

  function formatDocument(text, indentSize = 4) {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const rawLines = text.split(/\r?\n/);
    const blocks = [];
    const brackets = [];
    const levelOf = openBrackets => new Set(openBrackets.map(bracket => bracket.line)).size;

    let commentBlock = null;
    let previousBlank = false;

    const formatted = rawLines.map((rawLine, lineIndex) => {
      const trimmed = rawLine.trim();
      // `//:` の下の、字下げしたコメントの行は、`//:` の行からの字下げをそのまま保つ
      if (commentBlock) {
          const indentHere = rawLine.length - rawLine.trimStart().length;
          if (!trimmed) { previousBlank = true; return ""; }
          if (indentHere > commentBlock.base) return (commentBlock.out + rawLine.slice(commentBlock.base)).replace(/\s+$/, "");
          commentBlock = null;
      }
      if (!trimmed) {
        previousBlank = true;
        return "";
      }

      const code = maskNonCode(trimmed);
      const rawIndent = rawLine.length - rawLine.trimStart().length;
      const isCommentOnly = trimmed.startsWith("//");
      const leadingCloses = (/^[)\]}]+/.exec(code.replace(/\s+/g, "")) || [""])[0].length;
      const visibleBrackets = brackets.slice(0, Math.max(0, brackets.length - leadingCloses));
      if (!isCommentOnly) {
        const top = blocks[blocks.length - 1];
        if (top?.awaitingBody) {
          top.awaitingBody = false;
          if (rawIndent <= top.indent) top.flushIndent = rawIndent;
        } else {
          let siblingUsed = false;
          while (blocks.length && blocks[blocks.length - 1].depth === visibleBrackets.length) {
            const block = blocks[blocks.length - 1];
            let ends;
            if (block.flushIndent === undefined) {
              ends = rawIndent <= block.indent;
            } else if (previousBlank || rawIndent < block.flushIndent) {
              ends = true;
            } else if (!siblingUsed && /^\s*(?:>[?!]?>|(?:when|else|Catch)\b)/.test(code)) {
              ends = true;
              siblingUsed = true;
            } else {
              ends = false;
            }
            if (!ends) break;
            blocks.pop();
          }
        }
        previousBlank = false;
      }
      let openBlocks = blocks.filter(block => block.depth <= visibleBrackets.length).length;
      if (isCommentOnly) {
        let kept = 0;
        for (const block of blocks.slice(0, openBlocks)) {
          const inside = block.flushIndent === undefined ? rawIndent > block.indent : rawIndent >= block.flushIndent;
          if (!inside) break;
          kept += 1;
        }
        openBlocks = kept;
      }
      const level = openBlocks + levelOf(visibleBrackets);
      const line = " ".repeat(level * indentSize) + normalizePipelineSpacing(trimmed, code);
      if (trimmed.startsWith("//:")) commentBlock = { base: rawIndent, out: " ".repeat(level * indentSize) };

      if (!isCommentOnly) {
        let opened;
        let openedAt = -1;
        for (let index = 0; index < code.length; index += 1) {
          const ch = code[index];
          if (ch === "(" || ch === "[" || ch === "{") brackets.push({ ch, line: lineIndex });
          else if (ch === ")" || ch === "]" || ch === "}") {
            brackets.pop();
            while (blocks.length && blocks[blocks.length - 1].depth > brackets.length) blocks.pop();
            if (opened && opened.depth > brackets.length) opened = undefined;
          } else if (ch === ":" && !opened && isBlockColon(code, index, brackets[brackets.length - 1]?.ch)) {
            opened = { indent: rawIndent, depth: brackets.length };
            openedAt = index;
          }
        }
        if (opened) {
          opened.awaitingBody = /^\s*(?:\/\/.*)?$/.test(trimmed.slice(openedAt + 1));
          blocks.push(opened);
        }
      }
      return line;
    });
    return formatted.join(eol);
  }

  const OLD_CHECK_HEADER = /^(\s*)(when\b.*|else)\s*:\s*$/;

  function hasOldCheckSyntax(code) {
    return String(code).split(/\r?\n/).some((line) => OLD_CHECK_HEADER.test(line));
  }

  function migrateOldCheckSyntax(code) {
    const eol = String(code).includes("\r\n") ? "\r\n" : "\n";
    const lines = String(code).replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const match = OLD_CHECK_HEADER.exec(lines[i]);
      if (!match) { out.push(lines[i]); i += 1; continue; }
      const depth = match[1].length;
      out.push(`${match[1]}${match[2]} {`);
      i += 1;
      while (i < lines.length && (!lines[i].trim() || lines[i].length - lines[i].trimStart().length > depth)) {
        out.push(lines[i]);
        i += 1;
      }
      const tail = [];
      while (out.length && !out[out.length - 1].trim()) tail.push(out.pop());
      out.push(`${" ".repeat(depth)}}`);
      out.push(...tail.reverse());
    }
    return out.join(eol);
  }

  function opensBlockAtEnd(line) {
    const code = line
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`/g, "S")
      .replace(/\/\/.*$/, "")
      .trimEnd();
    return /(^|[^:]):$/.test(code);
  }

  function nextLineIndent(line, unit = "    ") {
    const indent = /^[ \t]*/.exec(line)[0];
    return opensBlockAtEnd(line) || /^\s*\/\/:/.test(line) ? indent + unit : indent;
  }

  function isBranchLine(line) {
    return /^\s*(?:else\s*:|Catch\b|when\b.*:)/.test(line);
  }

  // 丸括弧・角括弧・波括弧の外の `,` で分ける（位置も返す）
  function splitTopLevel(code, raw) {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index <= code.length; index += 1) {
      const char = code[index];
      if (char === "(" || char === "[" || char === "{") depth += 1;
      if (char === ")" || char === "]" || char === "}") depth -= 1;
      if (index === code.length || (char === "," && depth === 0)) {
        const text = raw.slice(start, index).trim();
        if (text) parts.push({ code: code.slice(start, index).trim(), text });
        start = index + 1;
      }
    }
    return parts;
  }

  // `(引数) >> pop Name:` の定義と，そのすぐ上の `//` の行（説明）を集める。
  // VS Code 拡張の findFunctionDefinitions と同じ読み方をする。
  function findFunctionDefinitions(text) {
    const definitions = [];
    const lines = String(text).split(/\r?\n/);
    let blockIndent = -1;
    lines.forEach((raw, lineNumber) => {
      const indentHere = raw.length - raw.trimStart().length;
      if (blockIndent >= 0 && (!raw.trim() || indentHere > blockIndent)) return;
      blockIndent = /^\s*\/\/:/.test(raw) ? indentHere : -1;
      const code = maskNonCode(raw);
      const head = /^\s*/.exec(code)[0].length;
      let paramCode = "";
      let paramRaw = "";
      let rest = code.slice(head);
      if (rest.startsWith("(")) {
        let depth = 0;
        let close = -1;
        for (let index = 0; index < rest.length; index += 1) {
          if (rest[index] === "(") depth += 1;
          else if (rest[index] === ")") {
            depth -= 1;
            if (depth === 0) { close = index; break; }
          }
        }
        if (close < 0) return;
        paramCode = rest.slice(1, close);
        paramRaw = raw.slice(head + 1, head + close);
        rest = rest.slice(close + 1);
        const arrow = /^\s*>>\s*/.exec(rest);
        if (!arrow) return;
        rest = rest.slice(arrow[0].length);
      } else {
        const single = /^([a-z_][a-zA-Z0-9_]*)\s*>>\s*/.exec(rest);
        if (single) {
          paramCode = single[1];
          paramRaw = single[1];
          rest = rest.slice(single[0].length);
        }
      }
      const match = /^pop\s+([A-Z][a-zA-Z0-9_]*)/.exec(rest);
      if (!match) return;
      const params = splitTopLevel(paramCode, paramRaw).map((part, index) => {
        const restParam = /^\[\s*([a-z_][a-zA-Z0-9_]*)\s*\]$/.exec(part.code);
        if (restParam) return { name: restParam[1], process: false, rest: true, label: part.text };
        const withDefault = /^(.*?)\s*>>\s*([A-Za-z_][a-zA-Z0-9_]*)$/.exec(part.code);
        const name = withDefault ? withDefault[2] : part.code;
        return {
          name,
          process: index > 0 && /^[A-Z]/.test(name),
          default: withDefault ? part.text.replace(/\s*>>\s*[A-Za-z_][a-zA-Z0-9_]*$/, "") : undefined,
          label: part.text,
        };
      });
      const doc = [];
      for (let above = lineNumber - 1; above >= 0; above -= 1) {
        const comment = /^\s*\/\/\s?(.*)$/.exec(lines[above] || "");
        if (!comment) break;
        doc.unshift(comment[1]);
      }
      definitions.push({
        name: match[1],
        params,
        doc: doc.join("\n").trim(),
        line: lineNumber,
        column: code.length - rest.length + match[0].length - match[1].length,
      });
    });
    return definitions;
  }

  function functionSignature(definition) {
    const params = definition.params.map((param) => param.label || param.name);
    if (!params.length) return `pop ${definition.name}`;
    if (params.length === 1 && !/[\s>[(]/.test(params[0])) return `${params[0]} >> pop ${definition.name}`;
    return `(${params.join(", ")}) >> pop ${definition.name}`;
  }

  return Object.freeze({ formatDocument, hasOldCheckSyntax, migrateOldCheckSyntax, nextLineIndent, isBranchLine, findFunctionDefinitions, functionSignature });
});
