const Redis = require('ioredis');
const logger = require('./logger');

const redisClient = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  db: 0,
  retryDelayOnFailover: 100,
  enableReadyCheck: true,
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  keepAlive: 30000,
  family: 4,
  keyPrefix: 'ecommerce:',
  retryDelayOnClusterDown: 100,
  enableOfflineQueue: true,
  scripts: {
    // Lua scripts for atomic operations
    unlock: `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `,
    rateLimit: `
      local key = KEYS[1]
      local limit = tonumber(ARGV[1])
      local window = tonumber(ARGV[2])
      local current = redis.call("INCR", key)
      if current == 1 then
        redis.call("EXPIRE", key, window)
      end
      return current
    `,
    cache: `
      local key = KEYS[1]
      local value = ARGV[1]
      local ttl = tonumber(ARGV[2])
      redis.call("SET", key, value, "EX", ttl)
      return redis.call("GET", key)
    `
  }
});

// Redis event handlers
redisClient.on('connect', () => {
  logger.info('🔗 Redis connecting...');
});

redisClient.on('ready', () => {
  logger.info('✅ Redis connected and ready to use');
});

redisClient.on('error', (error) => {
  logger.error('❌ Redis connection error:', error.message);
});

redisClient.on('close', () => {
  logger.info('🔌 Redis connection closed');
});

redisClient.on('reconnecting', () => {
  logger.info('🔄 Redis reconnecting...');
});

// Graceful shutdown
process.on('SIGINT', async () => {
  await redisClient.quit();
});

process.on('SIGTERM', async () => {
  await redisClient.quit();
});

// Redis utility functions
const setCache = async (key, value, ttl = 3600) => {
  try {
    const serializedValue = JSON.stringify(value);
    await redisClient.setex(key, ttl, serializedValue);
    return true;
  } catch (error) {
    logger.error('Redis setCache error:', error.message);
    return false;
  }
};

const getCache = async (key) => {
  try {
    const value = await redisClient.get(key);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.error('Redis getCache error:', error.message);
    return null;
  }
};

const deleteCache = async (key) => {
  try {
    await redisClient.del(key);
    return true;
  } catch (error) {
    logger.error('Redis deleteCache error:', error.message);
    return false;
  }
};

const existsCache = async (key) => {
  try {
    const exists = await redisClient.exists(key);
    return exists === 1;
  } catch (error) {
    logger.error('Redis existsCache error:', error.message);
    return false;
  }
};

const setCachePattern = async (pattern, value, ttl = 3600) => {
  try {
    const serializedValue = JSON.stringify(value);
    const keys = await redisClient.keys(pattern);
    if (keys.length > 0) {
      await redisClient.setex(keys[0], ttl, serializedValue);
    }
    return true;
  } catch (error) {
    logger.error('Redis setCachePattern error:', error.message);
    return false;
  }
};

const getCachePattern = async (pattern) => {
  try {
    const keys = await redisClient.keys(pattern);
    if (keys.length === 0) return null;

    const value = await redisClient.get(keys[0]);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.error('Redis getCachePattern error:', error.message);
    return null;
  }
};

const clearCachePattern = async (pattern) => {
  try {
    const keys = await redisClient.keys(pattern);
    if (keys.length > 0) {
      await redisClient.del(keys);
    }
    return true;
  } catch (error) {
    logger.error('Redis clearCachePattern error:', error.message);
    return false;
  }
};

const incrementCounter = async (key, ttl = 3600) => {
  try {
    const count = await redisClient.eval(
      redisClient.scripts.rateLimit,
      1,
      key,
      1000, // limit
      ttl
    );
    return count;
  } catch (error) {
    logger.error('Redis incrementCounter error:', error.message);
    return 0;
  }
};

const setLock = async (key, value, ttl = 30) => {
  try {
    const result = await redisClient.set(key, value, 'EX', ttl, 'NX');
    return result === 'OK';
  } catch (error) {
    logger.error('Redis setLock error:', error.message);
    return false;
  }
};

const unlock = async (key, value) => {
  try {
    const result = await redisClient.eval(
      redisClient.scripts.unlock,
      1,
      key,
      value
    );
    return result === 1;
  } catch (error) {
    logger.error('Redis unlock error:', error.message);
    return false;
  }
};

module.exports = {
  redisClient,
  setCache,
  getCache,
  deleteCache,
  existsCache,
  setCachePattern,
  getCachePattern,
  clearCachePattern,
  incrementCounter,
  setLock,
  unlock
};
