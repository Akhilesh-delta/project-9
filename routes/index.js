const express = require('express');
const router = express.Router();

// Import controllers
const UserController = require('../controllers/UserController');
const ProductController = require('../controllers/ProductController');
const VendorController = require('../controllers/VendorController');
const OrderController = require('../controllers/OrderController');
const CartController = require('../controllers/CartController');
const ReviewController = require('../controllers/ReviewController');
const CategoryController = require('../controllers/CategoryController');

// Import middleware
const { authenticate, authorize, rateLimit, validate } = require('../middleware');

// ========================================
// AUTHENTICATION ROUTES
// ========================================

// Public routes
router.post('/auth/register', rateLimit('auth'), UserController.register);
router.post('/auth/login', rateLimit('auth'), UserController.login);
router.post('/auth/logout', authenticate, UserController.logout);
router.post('/auth/refresh', UserController.refreshToken);
router.post('/auth/forgot-password', rateLimit('auth'), UserController.forgotPassword);
router.post('/auth/reset-password', rateLimit('auth'), UserController.resetPassword);
router.post('/auth/verify-email', rateLimit('auth'), UserController.verifyEmail);
router.post('/auth/resend-verification', rateLimit('auth'), UserController.resendVerification);
router.post('/auth/enable-2fa', authenticate, UserController.enableTwoFactor);
router.post('/auth/verify-2fa', authenticate, UserController.verifyTwoFactor);
router.post('/auth/disable-2fa', authenticate, UserController.disableTwoFactor);

// Social authentication
router.post('/auth/social/:provider', rateLimit('auth'), UserController.socialLogin);
router.post('/auth/social/link', authenticate, UserController.linkSocialAccount);
router.delete('/auth/social/:provider', authenticate, UserController.unlinkSocialAccount);

// ========================================
// USER MANAGEMENT ROUTES
// ========================================

// Profile management
router.get('/users/profile', authenticate, UserController.getProfile);
router.put('/users/profile', authenticate, validate('updateProfile'), UserController.updateProfile);
router.delete('/users/account', authenticate, UserController.deleteAccount);

// User preferences
router.get('/users/preferences', authenticate, UserController.getPreferences);
router.put('/users/preferences', authenticate, UserController.updatePreferences);

// User activity
router.get('/users/activity', authenticate, UserController.getRecentActivity);
router.get('/users/recommendations', authenticate, UserController.getRecommendations);
router.get('/users/stats', authenticate, UserController.getStats);

// Address management
router.get('/users/addresses', authenticate, UserController.getAddresses);
router.post('/users/addresses', authenticate, validate('address'), UserController.addAddress);
router.put('/users/addresses/:id', authenticate, validate('address'), UserController.updateAddress);
router.delete('/users/addresses/:id', authenticate, UserController.deleteAddress);

// Payment method management
router.get('/users/payment-methods', authenticate, UserController.getPaymentMethods);
router.post('/users/payment-methods', authenticate, validate('paymentMethod'), UserController.addPaymentMethod);
router.put('/users/payment-methods/:id', authenticate, validate('paymentMethod'), UserController.updatePaymentMethod);
router.delete('/users/payment-methods/:id', authenticate, UserController.deletePaymentMethod);

// Wishlist management
router.get('/users/wishlist', authenticate, UserController.getWishlist);
router.post('/users/wishlist', authenticate, UserController.addToWishlist);
router.delete('/users/wishlist/:productId', authenticate, UserController.removeFromWishlist);

// Order management
router.get('/users/orders', authenticate, UserController.getOrders);

// Review management
router.get('/users/reviews', authenticate, UserController.getReviews);

// Notification management
router.get('/users/notifications', authenticate, UserController.getNotifications);
router.put('/users/notifications/mark-read', authenticate, UserController.markNotificationsRead);
router.delete('/users/notifications/:id', authenticate, UserController.deleteNotification);

// ========================================
// PRODUCT ROUTES
// ========================================

// Public product routes
router.get('/products', ProductController.getAllProducts);
router.get('/products/:id', ProductController.getProductById);
router.get('/products/search', ProductController.searchProducts);
router.get('/products/search/suggestions', ProductController.getSearchSuggestions);

// Product reviews
router.get('/products/:id/reviews', ProductController.getProductReviews);
router.post('/products/:id/reviews', authenticate, ProductController.addProductReview);

// Product wishlist
router.post('/products/:id/wishlist', authenticate, ProductController.addToWishlist);
router.delete('/products/:id/wishlist', authenticate, ProductController.removeFromWishlist);

// Product recommendations
router.get('/products/:id/recommendations', ProductController.getProductRecommendations);

// Product analytics (vendor/admin only)
router.get('/products/:id/analytics', authenticate, authorize(['vendor', 'admin']), ProductController.getProductAnalytics);

// Protected product routes (vendor/admin only)
router.post('/products', authenticate, authorize(['vendor', 'admin']), validate('product'), ProductController.createProduct);
router.put('/products/:id', authenticate, authorize(['vendor', 'admin']), validate('product'), ProductController.updateProduct);
router.delete('/products/:id', authenticate, authorize(['vendor', 'admin']), ProductController.deleteProduct);

// Product media management
router.post('/products/:id/images', authenticate, authorize(['vendor', 'admin']), ProductController.uploadProductImage);
router.delete('/products/:id/images/:imageId', authenticate, authorize(['vendor', 'admin']), ProductController.deleteProductImage);

// Product inventory management
router.put('/products/:id/stock', authenticate, authorize(['vendor', 'admin']), ProductController.updateStock);
router.get('/products/:id/inventory', authenticate, authorize(['vendor', 'admin']), ProductController.getInventoryHistory);

// ========================================
// VENDOR ROUTES
// ========================================

// Vendor profile management
router.get('/vendors/profile', authenticate, authorize(['vendor']), VendorController.getProfile);
router.put('/vendors/profile', authenticate, authorize(['vendor']), VendorController.updateProfile);

// Vendor store management
router.get('/vendors/products', authenticate, authorize(['vendor']), VendorController.getProducts);
router.get('/vendors/orders', authenticate, authorize(['vendor']), VendorController.getOrders);
router.put('/vendors/orders/:id/status', authenticate, authorize(['vendor']), VendorController.updateOrderStatus);

// Vendor analytics
router.get('/vendors/analytics', authenticate, authorize(['vendor']), VendorController.getAnalytics);

// Vendor payouts
router.get('/vendors/payouts', authenticate, authorize(['vendor']), VendorController.getPayouts);
router.post('/vendors/payouts', authenticate, authorize(['vendor']), VendorController.requestPayout);

// Vendor reviews
router.get('/vendors/reviews', authenticate, authorize(['vendor']), VendorController.getReviews);
router.post('/vendors/reviews/:id/respond', authenticate, authorize(['vendor']), VendorController.respondToReview);

// ========================================
// ORDER ROUTES
// ========================================

// Order management
router.post('/orders', authenticate, validate('order'), OrderController.createOrder);
router.get('/orders', authenticate, OrderController.getOrders);
router.get('/orders/:id', authenticate, OrderController.getOrderById);
router.put('/orders/:id/cancel', authenticate, OrderController.cancelOrder);

// ========================================
// CART ROUTES
// ========================================

// Cart management (supports both authenticated and guest users)
router.get('/cart', CartController.getCart);
router.post('/cart/items', CartController.addItem);
router.put('/cart/items/:itemId', CartController.updateItem);
router.delete('/cart/items/:itemId', CartController.removeItem);
router.delete('/cart', CartController.clearCart);

// Cart discounts and promotions
router.post('/cart/coupon', CartController.applyCoupon);
router.delete('/cart/coupon/:couponId', CartController.removeCoupon);
router.post('/cart/gift-card', CartController.applyGiftCard);
router.delete('/cart/gift-card/:giftCardId', CartController.removeGiftCard);

// Cart utilities
router.post('/cart/share', CartController.shareCart);
router.post('/cart/merge', authenticate, CartController.mergeCart);
router.post('/cart/save', authenticate, CartController.saveCart);
router.get('/cart/saved', authenticate, CartController.getSavedCarts);
router.post('/cart/load/:savedCartId', authenticate, CartController.loadSavedCart);
router.delete('/cart/saved/:savedCartId', authenticate, CartController.deleteSavedCart);

// Cart analytics and recommendations
router.get('/cart/analytics', CartController.getCartAnalytics);
router.get('/cart/recommendations', CartController.getCartRecommendations);

// ========================================
// REVIEW ROUTES
// ========================================

// Review management
router.get('/reviews/product/:productId', ReviewController.getProductReviews);
router.get('/reviews/user', authenticate, ReviewController.getUserReviews);
router.post('/reviews', authenticate, validate('review'), ReviewController.createReview);
router.put('/reviews/:id', authenticate, validate('review'), ReviewController.updateReview);
router.delete('/reviews/:id', authenticate, ReviewController.deleteReview);

// Review interactions
router.post('/reviews/:id/vote', authenticate, ReviewController.voteReview);
router.post('/reviews/:id/report', authenticate, ReviewController.reportReview);
router.post('/reviews/:id/respond', authenticate, ReviewController.respondToReview);

// Review moderation (vendor/admin only)
router.put('/reviews/:id/moderate', authenticate, authorize(['vendor', 'admin']), ReviewController.moderateReview);

// Review analytics
router.get('/reviews/:id/analytics', ReviewController.getReviewAnalytics);
router.get('/reviews/statistics', ReviewController.getReviewStatistics);
router.get('/reviews/insights', ReviewController.getReviewInsights);

// ========================================
// CATEGORY ROUTES
// ========================================

// Category browsing
router.get('/categories/tree', CategoryController.getCategoryTree);
router.get('/categories', CategoryController.getAllCategories);
router.get('/categories/:id', CategoryController.getCategoryById);
router.get('/categories/popular', CategoryController.getPopularCategories);
router.get('/categories/search', CategoryController.searchCategories);

// Category products
router.get('/categories/:id/products', CategoryController.getCategoryProducts);

// Category analytics and insights
router.get('/categories/:id/analytics', CategoryController.getCategoryAnalytics);
router.get('/categories/:id/insights', CategoryController.getCategoryInsights);

// Category promotions
router.post('/categories/:id/promotions', authenticate, authorize(['vendor', 'admin']), CategoryController.createCategoryPromotion);
router.get('/categories/:id/promotions', CategoryController.getCategoryPromotions);

// Category management (admin only)
router.post('/categories', authenticate, authorize(['admin']), validate('category'), CategoryController.createCategory);
router.put('/categories/:id', authenticate, authorize(['admin']), validate('category'), CategoryController.updateCategory);
router.delete('/categories/:id', authenticate, authorize(['admin']), CategoryController.deleteCategory);

// ========================================
// PUBLIC API ROUTES
// ========================================

// Health check
router.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'API is healthy',
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
});

// API info
router.get('/info', (req, res) => {
  res.status(200).json({
    success: true,
    data: {
      name: 'Multi-Vendor E-commerce API',
      version: '1.0.0',
      description: 'Comprehensive e-commerce platform with multi-vendor support',
      features: [
        'User Authentication & Authorization',
        'Product Management',
        'Vendor Management',
        'Order Processing',
        'Cart Management',
        'Review System',
        'Category Management',
        'Payment Processing',
        'Analytics & Insights',
        'Search & Filtering',
        'Inventory Management',
        'Notification System',
        'Social Authentication',
        'Admin Panel Support'
      ],
      endpoints: {
        auth: '/api/v1/auth/*',
        users: '/api/v1/users/*',
        products: '/api/v1/products/*',
        vendors: '/api/v1/vendors/*',
        orders: '/api/v1/orders/*',
        cart: '/api/v1/cart/*',
        reviews: '/api/v1/reviews/*',
        categories: '/api/v1/categories/*'
      }
    }
  });
});

module.exports = router;
