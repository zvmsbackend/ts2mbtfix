#! /usr/bin/env node

import { parse } from "@babel/parser";
import { print } from "@putout/printer";
import { readFileSync, writeFileSync } from "fs";
import { type Identifier, type Expression } from "@babel/types";

const [, , filename] = process.argv;

if (!filename) {
    console.error("Please provide a JavaScript file to process.");
    process.exit(1);
}

const file = readFileSync(filename);
const ast = parse(file.toString(), {
    'sourceType': 'module',
});

interface ImportSpec {
    imported: string;
    local: string;
}

interface ImportDecl {
    source: string;
    specifiers(): ImportSpec[];
}

function getEsmImports(): ImportDecl[] | null {
    const imports = ast.program.body.filter(node => node.type === "ImportDeclaration");
    if (imports.length === 0) return null;
    return imports.map(node => {
        const specifiers = node.specifiers.map(spec => {
            if (spec.type === "ImportSpecifier") {
                return {
                    imported: (spec.imported as Identifier).name,
                    local: spec.local.name
                };
            }
            return null;
        }).filter(Boolean) as ImportSpec[];
        return {
            source: node.source.value,
            specifiers: () => specifiers
        }
    });
}

function getCjsImports(): ImportDecl[] {
    function isRequireCall(node: Expression): string | null {
        if (node.type !== "CallExpression") return null;
        if (node.callee.type !== "Identifier" || node.callee.name !== "require") return null;
        const args = node.arguments;
        if (args.length !== 1 || args[0]!.type !== "StringLiteral") return null;
        return args[0].value;
    }
    const imports = ast.program.body.filter(node => node.type === "VariableDeclaration");
    return imports.map(node => {
        if (node.declarations.length !== 1 || !node.declarations[0]!.init) return null;
        const decl = node.declarations[0]!;
        const source = isRequireCall(decl.init!);
        if (source === null) return null;
        const specifiers = node.declarations.map(decl => {
            if (decl.id.type !== "ObjectPattern") return null;
            const specs = []
            for (const prop of decl.id.properties) {
                if (prop.type !== "ObjectProperty" || prop.key.type !== "Identifier" || prop.value.type !== "Identifier") return null;
                specs.push({
                    imported: prop.key.name,
                    local: prop.value.name
                });
            }
            return specs;
        });
        return {
            source,
            specifiers: () => specifiers.flat().filter(Boolean) as ImportSpec[]
        }
    }).filter(Boolean) as ImportDecl[];
}

const imports = getEsmImports() || getCjsImports();

ast.program.body.forEach(node => {
    if (node.type !== "VariableDeclaration") return false;
    node.declarations.forEach(decl => {
        if (!decl.init || decl.init.type !== "CallExpression") return false;
        const init = decl.init;
        if (init.callee.type !== "Identifier" || !init.callee.name.includes("____ts2mbt__varimport")) return false;
        const args = init.arguments;
        if (args.length !== 1 || args[0]!.type !== "StringLiteral") return false;
        const arg = args[0].value;
        const match = arg.match(/^([\w_$]+) '([\w\._/-]+)'$/);
        if (match === null) return false;
        const varName = match[1];
        const source = match[2];
        const imp = imports.find(imp => imp.source === source)!;
        const substName = imp.specifiers().find(spec => spec.imported === varName)!.local;
        decl.init = {
            "type": "Identifier",
            "name": substName
        };
    });
});

writeFileSync(filename, print(ast));
