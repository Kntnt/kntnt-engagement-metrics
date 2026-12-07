/**
 * Evaluates the part of GitHub Actions' expression syntax that the
 * workflows' `if:` conditions use, so that a test can tell which jobs a run
 * starts (#51). Anything outside that part throws, so that a condition the
 * tests cannot read fails them instead of being read wrongly.
 *
 * Supported: `||`, `&&`, `!`, `==`, `!=`, parentheses, string literals,
 * `true`, `false`, `null`, context paths such as `inputs.dry-run`,
 * `startsWith()`, and the status functions `success()`, `always()`,
 * `failure()` and `cancelled()`, read as in a run where every job succeeds.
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
    case 'success':
    case 'always':
      return true
    case 'failure':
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

/**
 * Evaluates an expression.
 *
 * @param expression - The expression, with or without `${{ }}`.
 * @param contexts - The contexts it reads.
 * @returns Its value.
 */
export const evaluate = (expression: string, contexts: Contexts): Value => {
  const source = expression.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
  const tokens = tokenize(source)
  let at = 0
  const peek = (): string | undefined => tokens[at]
  const take = (expected?: string): string => {
    const token = tokens[at++]
    if (token === undefined || (expected !== undefined && token !== expected)) {
      throw new Error(`Expected ${expected ?? 'more'} in "${source}"`)
    }
    return token
  }

  // Precedence, from loosest: ||, &&, == and !=, !, then a value.
  const or = (): Value => {
    let value = and()
    while (peek() === '||') {
      take()
      const right = and()
      value = truthy(value) ? value : right
    }
    return value
  }
  const and = (): Value => {
    let value = comparison()
    while (peek() === '&&') {
      take()
      const right = comparison()
      value = truthy(value) ? right : value
    }
    return value
  }
  const comparison = (): Value => {
    const left = not()
    const operator = peek()
    if (operator !== '==' && operator !== '!=') return left
    take()
    const same = equal(left, not())
    return operator === '==' ? same : !same
  }
  const not = (): Value => {
    if (peek() !== '!') return primary()
    take()
    return !truthy(not())
  }
  const callArguments = (): Value[] => {
    take('(')
    const args: Value[] = []
    while (peek() !== ')') {
      args.push(or())
      if (peek() === ',') take(',')
    }
    take(')')
    return args
  }
  const primary = (): Value => {
    const token = take()
    if (token === '(') {
      const value = or()
      take(')')
      return value
    }
    const constant = literal(token)
    if (constant !== undefined) return constant.value
    if (!/^[A-Za-z_]/.test(token)) throw new Error(`Unexpected "${token}" in "${source}"`)
    return peek() === '(' ? call(token, callArguments()) : lookUp(token, contexts)
  }

  const value = or()
  if (at !== tokens.length) throw new Error(`Unexpected "${tokens[at]}" in "${source}"`)
  return value
}
