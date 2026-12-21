const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[process.env.LOG_LEVEL || 'info'] ?? LEVELS.info;

const stamp = () => new Date().toISOString();

function emit(level, scope, message, extra) {
  if (LEVELS[level] < threshold) return;
  const line = `${stamp()} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}`;
  const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
  if (extra !== undefined) stream.write(`${line} ${typeof extra === 'string' ? extra : JSON.stringify(extra)}\n`);
  else stream.write(`${line}\n`);
}

/**
 * @param {string} scope
 */
export function createLogger(scope) {
  return {
    debug: (message, extra) => emit('debug', scope, message, extra),
    info: (message, extra) => emit('info', scope, message, extra),
    warn: (message, extra) => emit('warn', scope, message, extra),
    error: (message, extra) => emit('error', scope, message, extra),
  };
}

export const log = createLogger('server');
