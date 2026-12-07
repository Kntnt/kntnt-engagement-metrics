/**
 * Evaluates the part of GitHub Actions' expression syntax that the
 * workflows' `if:` conditions use, so that a test can tell which jobs a run
 * starts (#51). Anything outside that part throws, so that a condition the
 * tests cannot read fails them instead of being read wrongly.
 *
 * Supported: `||`, `&&`, `!`, `==`, `!=`, parentheses, string literals,
 * `true`, `false`, `null`, context paths such as `inputs.dry-run`,
 * `startsWith()`, and `cancelled()`, read as in a run that is not
 * cancelled, as ci.yml's conditions use it.
 */

/** A value an expression can have. */
export type Value = string | boolean | null | Readonly<Record<string, unknown>>

/** The contexts an expression reads, such as `github` and `inputs`. */
export type Contexts = Readonly<Record<string, unknown>>

/**
 * Splits an expression into tokens.
 *
 * @param source - The expression, without `${{ }}`.
 * @returns The tokens: operators, parentheses, commas, quoted strings and
 *   words.
 */
const tokenize = (source: string): string[] => {
  const pattern = /\s*(\|\||&&|==|!=|!|\(|\)|,|'(?:[^']|'')*'|[A-Za-z_][\w.-]*)/y
  const tokens: string[] = []
  let at = 0
  while (at < source.length) {
    if (/^\s*$/.test(source.slice(at))) break
    pattern.lastIndex = at
    const match = pattern.exec(source)
    if (match?.[1] === undefined) throw new Error(`Cannot read "${source.slice(at)}"`)
    tokens.push(match[1])
    at = pattern.lastIndex
  }
  return tokens
}

/**
 * Whether a value counts as true, as GitHub reads it.
 *
 * @param value - The value.
 * @returns False for false, null and the empty string, else true.
 */
export const truthy = (value: Value): boolean => value !== false && value !== null && value !== ''

/**
 * Compares two values as `==` does, which ignores case in strings.
 *
 * @param a - The left value.
 * @param b - The right value.
 * @returns Whether they are equal.
 */
const equal = (a: Value, b: Value): boolean => {
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase()
  if (typeof a !== typeof b) throw new Error(`Cannot compare ${String(a)} with ${String(b)}`)
  return a === b
}

/**
 * Looks up a context path, such as `github.ref`.
 *
 * @param path - The path.
 * @param contexts - The contexts.
 * @returns The value, or null where the path leads nowhere.
 */
const lookUp = (path: string, contexts: Contexts): Value => {
  let value: unknown = contexts
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null) return null
    value = (value as Record<string, unknown>)[key]
  }
  return value === undefined ? null : (value as Value)
}

/**
 * Calls one of the supported functions.
 *
 * @param name - The function's name.
 * @param args - Its arguments.
 * @returns Its value.
 */
const call = (name: string, args: Value[]): Value => {
  switch (name) {
    case 'startsWith': {
      const [text, prefix] = args.map((arg) => String(arg ?? '').toLowerCase())
      return (text ?? '').startsWith(prefix ?? '')
    }
    case 'cancelled':
      return false
    default:
      throw new Error(`Unsupported function ${name}()`)
  }
}

/**
 * Reads a literal.
 *
 * @param token - A token.
 * @returns The literal's value, boxed, or undefined when the token is none.
 */
const literal = (token: string): { readonly value: Value } | undefined => {
  if (token.startsWith("'")) return { value: token.slice(1, -1).replaceAll("''", "'") }
  if (token === 'true' || token === 'false') return { value: token === 'true' }
  if (token === 'null') return { value: null }
  return undefined
}

/** A parse under way: the tokens, how far it has got, and what it reads. */
interface Parser {
  readonly source: string
  readonly tokens: readonly string[]
  readonly contexts: Contexts
  at: number
}

/**
 * The next token, without taking it.
 *
 * @param parser - The parse.
 * @returns The token, or undefined at the end.
 */
const peek = (parser: Parser): string | undefined => parser.tokens[parser.at]

/**
 * Takes the next token.
 *
 * @param parser - The parse.
 * @param expected - The token that must come, if any.
 * @returns The token.
 */
const take = (parser: Parser, expected?: string): string => {
  const token = parser.tokens[parser.at++]
  if (token === undefined || (expected !== undefined && token !== expected)) {
    throw new Error(`Expected ${expected ?? 'more'} in "${parser.source}"`)
  }
  return token
}

// Precedence, from loosest: ||, &&, == and !=, !, then a value. Each level
// reads the tighter levels below it.

/**
 * Reads `a || b || …`, which gives the first truthy value, else the last.
 *
 * @param parser - The parse.
 * @returns Its value.
 */
const or = (parser: Parser): Value => {
  let value = and(parser)
  while (peek(parser) === '||') {
    take(parser)
    const right = and(parser)
    value = truthy(value) ? value : right
  }
  return value
}

/**
 * Reads `a && b && …`, which gives the first falsy value, else the last.
 *
 * @param parser - The parse.
 * @returns Its value.
 */
const and = (parser: Parser): Value => {
  let value = comparison(parser)
  while (peek(parser) === '&&') {
    take(parser)
    const right = comparison(parser)
    value = truthy(value) ? right : value
  }
  return value
}

/**
 * Reads `a == b` or `a != b`, or a value alone.
 *
 * @param parser - The parse.
 * @returns Its value.
 */
const comparison = (parser: Parser): Value => {
  const left = not(parser)
  const operator = peek(parser)
  if (operator !== '==' && operator !== '!=') return left
  take(parser)
  const same = equal(left, not(parser))
  return operator === '==' ? same : !same
}

/**
 * Reads `!a`, or a value alone.
 *
 * @param parser - The parse.
 * @returns Its value.
 */
const not = (parser: Parser): Value => {
  if (peek(parser) !== '!') return primary(parser)
  take(parser)
  return !truthy(not(parser))
}

/**
 * Reads a function's arguments, in parentheses.
 *
 * @param parser - The parse.
 * @returns Their values.
 */
const callArguments = (parser: Parser): Value[] => {
  take(parser, '(')
  const args: Value[] = []
  while (peek(parser) !== ')') {
    args.push(or(parser))
    if (peek(parser) === ',') take(parser, ',')
  }
  take(parser, ')')
  return args
}

/**
 * Reads a value: an expression in parentheses, a literal, a call or a
 * context path.
 *
 * @param parser - The parse.
 * @returns Its value.
 */
const primary = (parser: Parser): Value => {
  const token = take(parser)
  if (token === '(') {
    const value = or(parser)
    take(parser, ')')
    return value
  }
  const constant = literal(token)
  if (constant !== undefined) return constant.value
  if (!/^[A-Za-z_]/.test(token)) throw new Error(`Unexpected "${token}" in "${parser.source}"`)
  if (peek(parser) === '(') return call(token, callArguments(parser))
  return lookUp(token, parser.contexts)
}

/**
 * Evaluates an expression.
 *
 * @param expression - The expression, with or without `${{ }}`.
 * @param contexts - The contexts it reads.
 * @returns Its value.
 */
export const evaluate = (expression: string, contexts: Contexts): Value => {
  const source = expression.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
  const parser: Parser = { source, tokens: tokenize(source), contexts, at: 0 }
  const value = or(parser)
  if (parser.at !== parser.tokens.length) {
    throw new Error(`Unexpected "${parser.tokens[parser.at]}" in "${source}"`)
  }
  return value
}
