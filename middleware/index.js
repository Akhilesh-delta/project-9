const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { User, Cart } = require('../models');
const logger = require('../config/logger');

// ========================================
// AUTHENTICATION MIDDLEWARE
// ========================================

/**
 * Authenticate user using JWT token
 */
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Access token is required'
      });
    }

    const token = authHeader.substring(7);

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Get user
    const user = await User.findByPk(decoded.id);

    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or inactive user'
      });
    }

    // Add user to request
    req.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      isVerified: user.isVerified,
      vendorId: user.role === 'vendor' ? user.vendorId : null
    };

    next();

  } catch (error) {
    logger.error('Authentication error:', error);

    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: 'Token has expired'
      });
    }

    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        error: 'Invalid token'
      });
    }

    res.status(500).json({
      success: false,
      error: 'Authentication failed'
    });
  }
};

// ========================================
// AUTHORIZATION MIDDLEWARE
// ========================================

/**
 * Authorize user based on roles
 */
const authorize = (roles = []) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required'
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Insufficient permissions'
      });
    }

    next();
  };
};

// ========================================
// RATE LIMITING MIDDLEWARE
// ========================================

/**
 * Rate limiting configurations
 */
const createRateLimit = (windowMs, max, message = 'Too many requests') => {
  return rateLimit({
    windowMs,
    max,
    message: {
      success: false,
      error: message
    },
    standardHeaders: true,
    legacyHeaders: false
  });
};

/**
 * Rate limit configurations for different endpoints
 */
const rateLimits = {
  auth: createRateLimit(15 * 60 * 1000, 5, 'Too many authentication attempts'), // 5 attempts per 15 minutes
  api: createRateLimit(15 * 60 * 1000, 100, 'Too many API requests'), // 100 requests per 15 minutes
  strict: createRateLimit(15 * 60 * 1000, 10, 'Too many requests from this IP'), // 10 requests per 15 minutes
  upload: createRateLimit(60 * 60 * 1000, 20, 'Too many upload requests') // 20 uploads per hour
};

// ========================================
// VALIDATION MIDDLEWARE
// ========================================

/**
 * Input validation schemas
 */
const validationSchemas = {
  // User validation
  updateProfile: {
    firstName: { type: 'string', min: 2, max: 50, optional: true },
    lastName: { type: 'string', min: 2, max: 50, optional: true },
    phone: { type: 'string', pattern: /^\+?[\d\s\-\(\)]+$/, optional: true },
    dateOfBirth: { type: 'date', optional: true },
    gender: { type: 'enum', values: ['male', 'female', 'other'], optional: true }
  },

  // Address validation
  address: {
    type: { type: 'enum', values: ['home', 'work', 'other'], required: true },
    firstName: { type: 'string', min: 2, max: 50, required: true },
    lastName: { type: 'string', min: 2, max: 50, required: true },
    company: { type: 'string', max: 100, optional: true },
    addressLine1: { type: 'string', min: 5, max: 255, required: true },
    addressLine2: { type: 'string', max: 255, optional: true },
    city: { type: 'string', min: 2, max: 100, required: true },
    state: { type: 'string', min: 2, max: 100, required: true },
    postalCode: { type: 'string', min: 3, max: 20, required: true },
    country: { type: 'string', min: 2, max: 2, required: true },
    phone: { type: 'string', pattern: /^\+?[\d\s\-\(\)]+$/, optional: true },
    isDefault: { type: 'boolean', optional: true }
  },

  // Payment method validation
  paymentMethod: {
    type: { type: 'enum', values: ['credit_card', 'debit_card', 'paypal', 'bank_transfer'], required: true },
    cardNumber: {
      type: 'string',
      pattern: /^\d{13,19}$/,
      required: function(data) { return ['credit_card', 'debit_card'].includes(data.type); }
    },
    expiryMonth: {
      type: 'number',
      min: 1,
      max: 12,
      required: function(data) { return ['credit_card', 'debit_card'].includes(data.type); }
    },
    expiryYear: {
      type: 'number',
      min: new Date().getFullYear(),
      required: function(data) { return ['credit_card', 'debit_card'].includes(data.type); }
    },
    cvv: {
      type: 'string',
      pattern: /^\d{3,4}$/,
      required: function(data) { return ['credit_card', 'debit_card'].includes(data.type); }
    },
    cardholderName: {
      type: 'string',
      min: 2,
      max: 100,
      required: function(data) { return ['credit_card', 'debit_card'].includes(data.type); }
    },
    billingAddress: { type: 'object', optional: true },
    isDefault: { type: 'boolean', optional: true }
  },

  // Product validation
  product: {
    name: { type: 'string', min: 3, max: 255, required: true },
    description: { type: 'string', min: 10, max: 5000, required: true },
    shortDescription: { type: 'string', min: 10, max: 500, optional: true },
    sku: { type: 'string', min: 3, max: 100, required: true },
    brand: { type: 'string', min: 2, max: 100, optional: true },
    price: { type: 'number', min: 0, required: true },
    compareAtPrice: { type: 'number', min: 0, optional: true },
    costPrice: { type: 'number', min: 0, optional: true },
    stockQuantity: { type: 'number', min: 0, required: true },
    minStockLevel: { type: 'number', min: 0, optional: true },
    maxStockLevel: { type: 'number', min: 1, optional: true },
    weight: { type: 'number', min: 0, optional: true },
    dimensions: { type: 'object', optional: true },
    categoryId: { type: 'uuid', required: true },
    tags: { type: 'array', optional: true },
    attributes: { type: 'array', optional: true },
    variants: { type: 'array', optional: true },
    seoTitle: { type: 'string', max: 60, optional: true },
    seoDescription: { type: 'string', max: 160, optional: true },
    seoKeywords: { type: 'array', optional: true },
    isActive: { type: 'boolean', optional: true },
    isFeatured: { type: 'boolean', optional: true },
    isDigital: { type: 'boolean', optional: true },
    isShippable: { type: 'boolean', optional: true },
    requiresShipping: { type: 'boolean', optional: true },
    trackQuantity: { type: 'boolean', optional: true },
    allowBackorders: { type: 'boolean', optional: true },
    requiresTax: { type: 'boolean', optional: true },
    taxCode: { type: 'string', optional: true }
  },

  // Order validation
  order: {
    items: {
      type: 'array',
      min: 1,
      required: true,
      schema: {
        productId: { type: 'uuid', required: true },
        quantity: { type: 'number', min: 1, required: true },
        variantId: { type: 'uuid', optional: true }
      }
    },
    shippingAddressId: { type: 'uuid', required: true },
    billingAddressId: { type: 'uuid', optional: true },
    paymentMethodId: { type: 'uuid', required: true },
    shippingMethod: { type: 'enum', values: ['standard', 'express', 'free', 'pickup'], optional: true },
    couponCode: { type: 'string', optional: true },
    giftCardCode: { type: 'string', optional: true },
    notes: { type: 'string', max: 1000, optional: true }
  },

  // Review validation
  review: {
    productId: { type: 'uuid', required: true },
    orderId: { type: 'uuid', optional: true },
    rating: { type: 'number', min: 1, max: 5, required: true },
    title: { type: 'string', min: 5, max: 100, required: true },
    content: { type: 'string', min: 10, max: 2000, required: true },
    pros: { type: 'string', max: 1000, optional: true },
    cons: { type: 'string', max: 1000, optional: true },
    isRecommended: { type: 'boolean', optional: true },
    images: { type: 'array', max: 10, optional: true },
    videos: { type: 'array', max: 5, optional: true }
  },

  // Category validation
  category: {
    name: { type: 'string', min: 2, max: 100, required: true },
    description: { type: 'string', max: 1000, optional: true },
    shortDescription: { type: 'string', max: 255, optional: true },
    parentId: { type: 'uuid', optional: true },
    sortOrder: { type: 'number', min: 0, optional: true },
    icon: { type: 'string', max: 100, optional: true },
    image: { type: 'url', optional: true },
    banner: { type: 'url', optional: true },
    isActive: { type: 'boolean', optional: true },
    isFeatured: { type: 'boolean', optional: true },
    isMenuItem: { type: 'boolean', optional: true },
    seoTitle: { type: 'string', max: 60, optional: true },
    seoDescription: { type: 'string', max: 160, optional: true },
    seoKeywords: { type: 'array', optional: true }
  }
};

/**
 * Validate input data
 */
const validate = (schemaName) => {
  return (req, res, next) => {
    const schema = validationSchemas[schemaName];

    if (!schema) {
      return next();
    }

    const errors = validateData(req.body, schema);

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        error: 'Validation failed',
        details: errors
      });
    }

    next();
  };
};

/**
 * Validate data against schema
 */
function validateData(data, schema) {
  const errors = [];

  for (const [field, rules] of Object.entries(schema)) {
    const value = data[field];

    // Check if required
    if (rules.required && (value === undefined || value === null || value === '')) {
      errors.push(`${field} is required`);
      continue;
    }

    // Skip validation if optional and not provided
    if (rules.optional && (value === undefined || value === null)) {
      continue;
    }

    // Check type
    if (rules.type && value !== undefined && value !== null) {
      if (rules.type === 'string' && typeof value !== 'string') {
        errors.push(`${field} must be a string`);
      } else if (rules.type === 'number' && typeof value !== 'number') {
        errors.push(`${field} must be a number`);
      } else if (rules.type === 'boolean' && typeof value !== 'boolean') {
        errors.push(`${field} must be a boolean`);
      } else if (rules.type === 'array' && !Array.isArray(value)) {
        errors.push(`${field} must be an array`);
      } else if (rules.type === 'object' && typeof value !== 'object') {
        errors.push(`${field} must be an object`);
      } else if (rules.type === 'uuid' && !isValidUUID(value)) {
        errors.push(`${field} must be a valid UUID`);
      } else if (rules.type === 'url' && !isValidURL(value)) {
        errors.push(`${field} must be a valid URL`);
      } else if (rules.type === 'date' && !isValidDate(value)) {
        errors.push(`${field} must be a valid date`);
      } else if (rules.type === 'enum' && !rules.values.includes(value)) {
        errors.push(`${field} must be one of: ${rules.values.join(', ')}`);
      }
    }

    // Check string constraints
    if (typeof value === 'string' && rules.min && value.length < rules.min) {
      errors.push(`${field} must be at least ${rules.min} characters`);
    }

    if (typeof value === 'string' && rules.max && value.length > rules.max) {
      errors.push(`${field} must be at most ${rules.max} characters`);
    }

    // Check number constraints
    if (typeof value === 'number' && rules.min !== undefined && value < rules.min) {
      errors.push(`${field} must be at least ${rules.min}`);
    }

    if (typeof value === 'number' && rules.max !== undefined && value > rules.max) {
      errors.push(`${field} must be at most ${rules.max}`);
    }

    // Check pattern
    if (rules.pattern && typeof value === 'string' && !rules.pattern.test(value)) {
      errors.push(`${field} format is invalid`);
    }

    // Check array constraints
    if (Array.isArray(value)) {
      if (rules.min !== undefined && value.length < rules.min) {
        errors.push(`${field} must have at least ${rules.min} items`);
      }

      if (rules.max !== undefined && value.length > rules.max) {
        errors.push(`${field} must have at most ${rules.max} items`);
      }

      // Validate array items if schema provided
      if (rules.schema && rules.schema.length > 0) {
        value.forEach((item, index) => {
          const itemErrors = validateData(item, rules.schema);
          itemErrors.forEach(error => {
            errors.push(`${field}[${index}].${error}`);
          });
        });
      }
    }

    // Check conditional requirements
    if (rules.required && typeof rules.required === 'function') {
      if (rules.required(data) && (value === undefined || value === null || value === '')) {
        errors.push(`${field} is required`);
      }
    }
  }

  return errors;
}

// ========================================
// UTILITY FUNCTIONS
// ========================================

/**
 * Check if string is valid UUID
 */
function isValidUUID(str) {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return uuidRegex.test(str);
}

/**
 * Check if string is valid URL
 */
function isValidURL(str) {
  try {
    new URL(str);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if string is valid date
 */
function isValidDate(str) {
  return !isNaN(Date.parse(str));
}

// ========================================
// GUEST CART MIDDLEWARE
// ========================================

/**
 * Handle guest cart sessions
 */
const handleGuestCart = async (req, res, next) => {
  try {
    // Get session ID from cookie or create new one
    let sessionId = req.cookies?.sessionId;

    if (!sessionId) {
      sessionId = require('uuid').v4();
      res.cookie('sessionId', sessionId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
      });
    }

    // Add session info to request
    req.sessionId = sessionId;

    next();

  } catch (error) {
    logger.error('Guest cart middleware error:', error);
    next();
  }
};

// ========================================
// ERROR HANDLING MIDDLEWARE
// ========================================

/**
 * Global error handler
 */
const errorHandler = (err, req, res, next) => {
  logger.error('Unhandled error:', err);

  res.status(500).json({
    success: false,
    error: 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { details: err.message })
  });
};

/**
 * 404 handler
 */
const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found'
  });
};

module.exports = {
  authenticate,
  authorize,
  rateLimit: (type = 'api') => rateLimits[type] || rateLimits.api,
  validate,
  handleGuestCart,
  errorHandler,
  notFoundHandler,
  rateLimits
};
