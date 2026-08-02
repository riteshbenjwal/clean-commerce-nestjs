import { LoggerService } from '@nestjs/common';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
} from 'fs';
import { join, resolve } from 'path';

type LogLevel = 'error' | 'warn' | 'log' | 'debug' | 'verbose';

interface FileRotatingNestLoggerOptions {
  logDir: string;
  appLogFileName: string;
  errorLogFileName: string;
  maxSizeBytes: number;
  maxFiles: number;
  console: boolean;
  level: LogLevel;
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  log: 2,
  debug: 3,
  verbose: 4,
};

export class FileRotatingNestLoggerAdapter implements LoggerService {
  private readonly options: FileRotatingNestLoggerOptions;

  constructor(options?: Partial<FileRotatingNestLoggerOptions>) {
    this.options = {
      logDir: resolve(process.cwd(), 'logs'),
      appLogFileName: 'app.log',
      errorLogFileName: 'error.log',
      maxSizeBytes: 10 * 1024 * 1024,
      maxFiles: 10,
      console: true,
      level: 'log',
      ...options,
    };

    mkdirSync(this.options.logDir, { recursive: true });
  }

  log(message: unknown, context?: string): void {
    this.write('log', message, undefined, context);
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.write('error', message, trace, context);
  }

  warn(message: unknown, context?: string): void {
    this.write('warn', message, undefined, context);
  }

  debug(message: unknown, context?: string): void {
    this.write('debug', message, undefined, context);
  }

  verbose(message: unknown, context?: string): void {
    this.write('verbose', message, undefined, context);
  }

  private write(
    level: LogLevel,
    message: unknown,
    trace?: string,
    context?: string,
  ): void {
    if (!this.shouldWrite(level)) {
      return;
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      context,
      message: this.normalizeMessage(message),
      trace,
    };

    const line = `${JSON.stringify(entry)}\n`;

    this.appendWithRotation(this.options.appLogFileName, line);

    if (level === 'error') {
      this.appendWithRotation(this.options.errorLogFileName, line);
    }

    if (this.options.console) {
      this.writeToConsole(level, entry.message, trace, context);
    }
  }

  private shouldWrite(level: LogLevel): boolean {
    return LEVEL_PRIORITY[level] <= LEVEL_PRIORITY[this.options.level];
  }

  private appendWithRotation(fileName: string, line: string): void {
    const filePath = join(this.options.logDir, fileName);

    if (this.shouldRotate(filePath, Buffer.byteLength(line))) {
      this.rotate(filePath, fileName);
    }

    appendFileSync(filePath, line, 'utf8');
  }

  private shouldRotate(filePath: string, incomingBytes: number): boolean {
    if (!existsSync(filePath)) {
      return false;
    }

    return statSync(filePath).size + incomingBytes > this.options.maxSizeBytes;
  }

  private rotate(filePath: string, fileName: string): void {
    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .replace('T', '_')
      .replace('Z', '');
    const rotatedFileName = `${fileName}.${timestamp}`;

    renameSync(filePath, join(this.options.logDir, rotatedFileName));
    this.cleanupOldFiles(fileName);
  }

  private cleanupOldFiles(fileName: string): void {
    const rotatedFiles = readdirSync(this.options.logDir)
      .filter((name) => name.startsWith(`${fileName}.`))
      .map((name) => ({
        name,
        path: join(this.options.logDir, name),
        modifiedAt: statSync(join(this.options.logDir, name)).mtimeMs,
      }))
      .sort((a, b) => b.modifiedAt - a.modifiedAt);

    for (const file of rotatedFiles.slice(this.options.maxFiles)) {
      unlinkSync(file.path);
    }
  }

  private normalizeMessage(message: unknown): unknown {
    if (message instanceof Error) {
      return {
        name: message.name,
        message: message.message,
        stack: message.stack,
      };
    }

    return message;
  }

  private writeToConsole(
    level: LogLevel,
    message: unknown,
    trace?: string,
    context?: string,
  ): void {
    const prefix = context ? `[${context}]` : '';
    const formatted = `${prefix} ${String(message)}`.trim();

    if (level === 'error') {
      console.error(formatted, trace ?? '');
      return;
    }

    if (level === 'warn') {
      console.warn(formatted);
      return;
    }

    console.log(formatted);
  }
}

export function createFileRotatingNestLogger(): FileRotatingNestLoggerAdapter {
  return new FileRotatingNestLoggerAdapter({
    logDir: resolve(process.cwd(), process.env.LOG_DIR ?? 'logs'),
    appLogFileName: process.env.LOG_APP_FILE ?? 'app.log',
    errorLogFileName: process.env.LOG_ERROR_FILE ?? 'error.log',
    maxSizeBytes: parseSize(process.env.LOG_MAX_SIZE ?? '10m'),
    maxFiles: parsePositiveInteger(process.env.LOG_MAX_FILES ?? '10', 10),
    console: process.env.LOG_CONSOLE !== 'false',
    level: parseLogLevel(process.env.LOG_LEVEL ?? 'log'),
  });
}

function parseLogLevel(value: string): LogLevel {
  const normalized = value.toLowerCase();

  if (
    normalized === 'error' ||
    normalized === 'warn' ||
    normalized === 'log' ||
    normalized === 'debug' ||
    normalized === 'verbose'
  ) {
    return normalized;
  }

  return 'log';
}

function parsePositiveInteger(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseSize(value: string): number {
  const match = value
    .trim()
    .toLowerCase()
    .match(/^(\d+)(b|kb|k|mb|m|gb|g)?$/);

  if (!match) {
    return 10 * 1024 * 1024;
  }

  const amount = Number.parseInt(match[1], 10);
  const unit = match[2] ?? 'b';

  switch (unit) {
    case 'gb':
    case 'g':
      return amount * 1024 * 1024 * 1024;
    case 'mb':
    case 'm':
      return amount * 1024 * 1024;
    case 'kb':
    case 'k':
      return amount * 1024;
    default:
      return amount;
  }
}
