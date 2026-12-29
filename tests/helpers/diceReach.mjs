import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import {
  listClientSources,
  listSystemSources,
  toSystemPath,
} from './clientSources.mjs';
import { systemRoot } from './engineBundle.mjs';

const require = createRequire(join(systemRoot, 'package.json'));

const { parse } = require('@vue/compiler-sfc');
const typescript = require('typescript');

/** Генератор случайности браузера: с него начинаются все бросающие функции */
const RANDOM_CALL = 'Math.random';

/** Каталог движка от корня системы */
const ENGINE_DIRECTORY = 'src/engine/';

/** Модуль движка для клиента: функция с тем же именем из другого места не в счёт */
const ENGINE_IMPORT = 'system/dnd.js';

/**
 * Разбирает исходник; у компонента — его скрипты.
 *
 * @param {string} path - абсолютный путь
 * @returns {object} дерево разбора
 */
function parseSource(path) {
  const content = readFileSync(path, 'utf8');

  if (!path.endsWith('.vue')) {
    return typescript.createSourceFile(
      path,
      content,
      typescript.ScriptTarget.Latest,
      true,
    );
  }

  const { script, scriptSetup } = parse(content).descriptor;

  return typescript.createSourceFile(
    `${path}.ts`,
    `${script?.content ?? ''}\n${scriptSetup?.content ?? ''}`,
    typescript.ScriptTarget.Latest,
    true,
  );
}

/**
 * Обходит все узлы дерева.
 *
 * @param {object} node - корень
 * @param {Function} visit - что сделать с узлом
 */
function walk(node, visit) {
  visit(node);
  typescript.forEachChild(node, (child) => walk(child, visit));
}

/**
 * Обращение ли это к генератору случайности.
 *
 * @param {object} node - узел
 * @returns {boolean} `true` для `Math.random`
 */
function isRandomCall(node) {
  return (
    typescript.isPropertyAccessExpression(node)
    && node.getText() === RANDOM_CALL
  );
}

/**
 * Функции движка, которые бросают кости сами или через другие: от
 * `Math.random` вверх по вызовам. Список собирается из кода — новая бросающая
 * функция попадёт в него без правки теста.
 *
 * @returns {Set<string>} имена функций
 */
export function listRollingEngineFunctions() {
  /** Функция верхнего уровня → имена, которые она упоминает */
  const mentions = new Map();
  const rolling = new Set();

  const enginePaths = listSystemSources().filter((path) =>
    toSystemPath(path).startsWith(ENGINE_DIRECTORY),
  );

  for (const path of enginePaths) {
    for (const statement of parseSource(path).statements) {
      const declaration = typescript.isVariableStatement(statement)
        ? statement.declarationList.declarations[0]
        : statement;

      const isNamed =
        typescript.isFunctionDeclaration(statement)
        || typescript.isVariableStatement(statement);

      if (!isNamed || !declaration.name) {
        continue;
      }

      const name = declaration.name.getText();
      const names = new Set();

      walk(statement, (node) => {
        if (isRandomCall(node)) {
          rolling.add(name);
        } else if (
          typescript.isIdentifier(node)
          && !typescript.isPropertyAccessExpression(node.parent)
        ) {
          names.add(node.text);
        }
      });

      mentions.set(name, names);
    }
  }

  // Пока находятся новые: функция, зовущая бросающую, бросает и сама
  for (let known = -1; known !== rolling.size;) {
    known = rolling.size;

    for (const [name, names] of mentions) {
      if ([...names].some((mentioned) => rolling.has(mentioned))) {
        rolling.add(name);
      }
    }
  }

  return rolling;
}

/**
 * Места клиента, где кости бросает браузер: `Math.random` и вызовы бросающих
 * функций движка.
 *
 * @returns {Array<{ file: string, name: string, argumentCount: number }>} места
 */
export function listClientDiceCalls() {
  const rolling = listRollingEngineFunctions();
  const calls = [];

  for (const path of listClientSources()) {
    const sourceFile = parseSource(path);
    const file = toSystemPath(path);
    const usesEngine = sourceFile.text.includes(ENGINE_IMPORT);

    walk(sourceFile, (node) => {
      if (isRandomCall(node)) {
        calls.push({ file, name: RANDOM_CALL, argumentCount: 0 });
      } else if (
        usesEngine
        && typescript.isCallExpression(node)
        && rolling.has(node.expression.getText())
      ) {
        calls.push({
          file,
          name: node.expression.getText(),
          argumentCount: node.arguments.length,
        });
      }
    });
  }

  return calls;
}
