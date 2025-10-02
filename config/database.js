const { Sequelize } = require('sequelize');
const mysql = require('mysql2/promise');
const logger = require('./logger');

const sequelize = new Sequelize(
  process.env.DB_NAME || 'ecommerce_db',
  process.env.DB_USER || 'root',
  process.env.DB_PASSWORD || 'password',
  {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 3306,
    dialect: 'mysql',
    dialectModule: mysql,
    logging: process.env.NODE_ENV === 'development' ? logger.info.bind(logger) : false,
    pool: {
      max: 20,
      min: 5,
      acquire: 60000,
      idle: 10000,
      evict: 1000,
    },
    define: {
      timestamps: true,
      underscored: true,
      paranoid: true,
      freezeTableName: true,
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
      indexes: [
        {
          unique: true,
          fields: ['id'],
        },
      ],
    },
    retry: {
      max: 3,
      backoffBase: 100,
      backoffExponent: 1.5,
    },
    transactionType: 'IMMEDIATE',
    isolationLevel: Sequelize.Transaction.ISOLATION_LEVELS.READ_COMMITTED,
  }
);

// Test database connection
const connectDB = async () => {
  try {
    await sequelize.authenticate();
    logger.info('✅ Database connection established successfully.');

    // Sync database (create tables if they don't exist)
    if (process.env.NODE_ENV === 'development') {
      await sequelize.sync({ alter: true });
      logger.info('📊 Database synchronized successfully.');
    }

    return sequelize;
  } catch (error) {
    logger.error('❌ Database connection failed:', error.message);

    // Retry connection after 5 seconds
    setTimeout(async () => {
      logger.info('🔄 Retrying database connection...');
      await connectDB();
    }, 5000);

    throw error;
  }
};

// Graceful shutdown
process.on('SIGINT', async () => {
  await sequelize.close();
  logger.info('Database connection closed.');
});

process.on('SIGTERM', async () => {
  await sequelize.close();
  logger.info('Database connection closed.');
});

module.exports = {
  sequelize,
  connectDB,
  Sequelize
};
