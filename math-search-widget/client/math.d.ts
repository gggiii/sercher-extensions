/**
 * Types for the parts of the vendored math.js this widget uses. Its own types import packages
 * this repo doesn't install, so they aren't vendored with it.
 */

export type MathNode =
    | ConstantNode
    | SymbolNode
    | OperatorNode
    | FunctionNode
    | ParenthesisNode
    | UnsupportedNode;

export interface ConstantNode extends NodeMethods {
    type: 'ConstantNode';
    value: unknown;
}

export interface SymbolNode extends NodeMethods {
    type: 'SymbolNode';
    name: string;
}

export interface OperatorNode extends NodeMethods {
    type: 'OperatorNode';
    // The written operator, like "*", and the math.js function it calls, like "multiply".
    op: string;
    fn: string;
    args: MathNode[];
    // Written without an operator, as in "2x".
    implicit: boolean;
    // "15%", read as 15 / 100.
    isPercentage: boolean;
}

export interface FunctionNode extends NodeMethods {
    type: 'FunctionNode';
    fn: MathNode;
    args: MathNode[];
}

export interface ParenthesisNode extends NodeMethods {
    type: 'ParenthesisNode';
    content: MathNode;
}

// Parts of the syntax the widget doesn't read, like matrices, assignments or ranges.
export interface UnsupportedNode extends NodeMethods {
    type:
        | 'AccessorNode'
        | 'ArrayNode'
        | 'AssignmentNode'
        | 'BlockNode'
        | 'ConditionalNode'
        | 'FunctionAssignmentNode'
        | 'IndexNode'
        | 'ObjectNode'
        | 'RangeNode'
        | 'RelationalNode';
}

export interface ToStringOptions {
    parenthesis?: 'keep' | 'auto' | 'all';
    implicit?: 'hide' | 'show';
    // Called for every node. Returning undefined prints the node the default way.
    handler?: (node: MathNode, options: ToStringOptions) => string | undefined;
}

export interface FormatOptions {
    precision?: number;
    // Exponents outside these print in exponential notation.
    lowerExp?: number;
    upperExp?: number;
}

export interface CompiledExpression {
    evaluate(scope?: Record<string, unknown>): unknown;
}

interface NodeMethods {
    compile(): CompiledExpression;
    toString(options?: ToStringOptions): string;
    // Every node in the tree, this one included, that passes the test. path is "fn" for a function's name.
    filter(
        test: (
            node: MathNode,
            path: string | null,
            parent: MathNode | null,
        ) => boolean,
    ): MathNode[];
}

/**
 * Throws a SyntaxError on text it can't read.
 */
export function parse(expression: string): MathNode;

export function format(value: number, options?: FormatOptions): string;
