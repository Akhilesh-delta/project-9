'use strict';
const { Model, Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const slugify = require('slugify');

module.exports = (sequelize, DataTypes) => {
  class Category extends Model {
    /**
     * Helper method for defining associations.
     */
    static associate(models) {
      // Define associations here
      Category.belongsTo(models.Category, {
        foreignKey: 'parentId',
        as: 'parent',
        onDelete: 'SET NULL'
      });

      Category.hasMany(models.Category, {
        foreignKey: 'parentId',
        as: 'children',
        onDelete: 'SET NULL'
      });

      Category.hasMany(models.Product, {
        foreignKey: 'categoryId',
        as: 'products',
        onDelete: 'SET NULL',
        hooks: true
      });

      Category.hasMany(models.CategoryImage, {
        foreignKey: 'categoryId',
        as: 'images',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.hasMany(models.CategoryBanner, {
        foreignKey: 'categoryId',
        as: 'banners',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.hasMany(models.CategorySEO, {
        foreignKey: 'categoryId',
        as: 'seo',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.hasMany(models.CategoryFilter, {
        foreignKey: 'categoryId',
        as: 'filters',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.hasMany(models.CategoryAttribute, {
        foreignKey: 'categoryId',
        as: 'attributes',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.belongsToMany(models.Product, {
        through: models.ProductCategory,
        foreignKey: 'categoryId',
        otherKey: 'productId',
        as: 'categorizedProducts'
      });

      Category.belongsToMany(models.Vendor, {
        through: models.VendorCategory,
        foreignKey: 'categoryId',
        otherKey: 'vendorId',
        as: 'authorizedVendors'
      });

      Category.hasMany(models.CategoryPromotion, {
        foreignKey: 'categoryId',
        as: 'promotions',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.hasMany(models.CategoryAnalytics, {
        foreignKey: 'categoryId',
        as: 'analytics',
        onDelete: 'CASCADE',
        hooks: true
      });

      Category.hasMany(models.CategoryNotification, {
        foreignKey: 'categoryId',
        as: 'notifications',
        onDelete: 'CASCADE',
        hooks: true
      });
    }

    /**
     * Static methods
     */

    // Get category tree
    static async getCategoryTree(includeInactive = false) {
      const whereClause = {};
      if (!includeInactive) {
        whereClause.isActive = true;
      }

      const categories = await this.findAll({
        where: whereClause,
        include: [{
          model: sequelize.models.Category,
          as: 'children',
          where: includeInactive ? {} : { isActive: true },
          required: false,
          include: [{
            model: sequelize.models.Category,
            as: 'children',
            where: includeInactive ? {} : { isActive: true },
            required: false
          }]
        }],
        order: [['sortOrder', 'ASC'], ['name', 'ASC']]
      });

      return this.buildCategoryTree(categories);
    }

    // Build category tree from flat array
    static buildCategoryTree(categories, parentId = null) {
      const tree = [];

      for (const category of categories) {
        if (category.parentId === parentId) {
          const children = this.buildCategoryTree(categories, category.id);
          tree.push({
            ...category.toJSON(),
            children,
            hasChildren: children.length > 0
          });
        }
      }

      return tree;
    }

    // Get category path (breadcrumb)
    static async getCategoryPath(categoryId) {
      const path = [];
      let currentCategory = await this.findByPk(categoryId);

      while (currentCategory) {
        path.unshift({
          id: currentCategory.id,
          name: currentCategory.name,
          slug: currentCategory.slug
        });

        if (currentCategory.parentId) {
          currentCategory = await this.findByPk(currentCategory.parentId);
        } else {
          currentCategory = null;
        }
      }

      return path;
    }

    // Get popular categories
    static async getPopularCategories(limit = 10) {
      const categories = await this.findAll({
        where: { isActive: true },
        attributes: [
          'id',
          'name',
          'slug',
          'icon',
          'image',
          'productCount',
          'viewCount'
        ],
        order: [['productCount', 'DESC'], ['viewCount', 'DESC']],
        limit,
        include: [{
          model: sequelize.models.CategoryImage,
          as: 'images',
          where: { isPrimary: true },
          required: false,
          attributes: ['url']
        }]
      });

      return categories;
    }

    // Search categories
    static async searchCategories(query, limit = 20) {
      const categories = await this.findAll({
        where: {
          isActive: true,
          [Op.or]: [
            { name: { [Op.iLike]: `%${query}%` } },
            { description: { [Op.iLike]: `%${query}%` } },
            { slug: { [Op.iLike]: `%${query}%` } }
          ]
        },
        limit,
        order: [['name', 'ASC']],
        attributes: ['id', 'name', 'slug', 'description', 'icon']
      });

      return categories;
    }

    /**
     * Instance methods
     */

    // Generate slug
    generateSlug() {
      return slugify(this.name, {
        lower: true,
        strict: true,
        remove: /[*+~.()'"!:@]/g
      });
    }

    // Get category level (depth in hierarchy)
    async getLevel() {
      let level = 0;
      let currentCategory = this;

      while (currentCategory.parentId) {
        level++;
        currentCategory = await sequelize.models.Category.findByPk(currentCategory.parentId);
        if (!currentCategory) break;
      }

      return level;
    }

    // Get all parent categories
    async getParents() {
      const parents = [];
      let currentCategory = this;

      while (currentCategory.parentId) {
        currentCategory = await sequelize.models.Category.findByPk(currentCategory.parentId);
        if (currentCategory) {
          parents.unshift(currentCategory);
        } else {
          break;
        }
      }

      return parents;
    }

    // Get all child categories (recursive)
    async getAllChildren() {
      const children = await sequelize.models.Category.findAll({
        where: {
          [Op.or]: await this.getChildIds(this.id)
        },
        order: [['sortOrder', 'ASC'], ['name', 'ASC']]
      });

      return children;
    }

    // Get all child category IDs (recursive)
    async getChildIds(parentId) {
      const directChildren = await sequelize.models.Category.findAll({
        where: { parentId },
        attributes: ['id']
      });

      const childIds = [parentId];

      for (const child of directChildren) {
        const grandChildIds = await this.getChildIds(child.id);
        childIds.push(...grandChildIds);
      }

      return childIds;
    }

    // Get category products
    async getProducts(options = {}) {
      const {
        page = 1,
        limit = 20,
        sortBy = 'createdAt',
        sortOrder = 'DESC',
        priceMin = null,
        priceMax = null,
        rating = null,
        inStock = null,
        featured = null,
        onSale = null
      } = options;

      const whereClause = {
        categoryId: {
          [Op.in]: await this.getChildIds(this.id)
        },
        isActive: true
      };

      if (priceMin !== null) {
        whereClause.price = { [Op.gte]: priceMin };
      }

      if (priceMax !== null) {
        if (whereClause.price) {
          whereClause.price[Op.lte] = priceMax;
        } else {
          whereClause.price = { [Op.lte]: priceMax };
        }
      }

      if (rating !== null) {
        whereClause.averageRating = { [Op.gte]: rating };
      }

      if (inStock === true) {
        whereClause.stockQuantity = { [Op.gt]: 0 };
      }

      if (featured === true) {
        whereClause.isFeatured = true;
      }

      if (onSale === true) {
        // This would need a more complex query for products on sale
        whereClause.id = { [Op.in]: [] }; // Placeholder
      }

      const products = await sequelize.models.Product.findAndCountAll({
        where: whereClause,
        include: [
          { model: sequelize.models.Category, as: 'category' },
          { model: sequelize.models.Vendor, as: 'vendor' },
          { model: sequelize.models.ProductImage, as: 'images', where: { isPrimary: true }, required: false }
        ],
        order: [[sortBy, sortOrder]],
        limit,
        offset: (page - 1) * limit
      });

      return {
        products: products.rows,
        total: products.count,
        page,
        limit,
        totalPages: Math.ceil(products.count / limit)
      };
    }

    // Update product count
    async updateProductCount() {
      const productCount = await sequelize.models.Product.count({
        where: {
          categoryId: {
            [Op.in]: await this.getChildIds(this.id)
          },
          isActive: true,
          stockQuantity: { [Op.gt]: 0 }
        }
      });

      this.productCount = productCount;
      await this.save({ fields: ['productCount'] });
    }

    // Get category statistics
    async getStatistics(timeframe = '30d') {
      const now = new Date();
      const startDate = new Date();

      switch (timeframe) {
        case '7d':
          startDate.setDate(now.getDate() - 7);
          break;
        case '30d':
          startDate.setDate(now.getDate() - 30);
          break;
        case '90d':
          startDate.setDate(now.getDate() - 90);
          break;
        default:
          startDate.setDate(now.getDate() - 30);
      }

      // Get view statistics
      const views = await sequelize.models.CategoryAnalytics.count({
        where: {
          categoryId: this.id,
          createdAt: { [Op.gte]: startDate }
        }
      });

      // Get product statistics
      const products = await sequelize.models.Product.count({
        where: {
          categoryId: {
            [Op.in]: await this.getChildIds(this.id)
          },
          createdAt: { [Op.gte]: startDate }
        }
      });

      // Get sales statistics
      const sales = await sequelize.models.OrderItem.sum('quantity', {
        include: [{
          model: sequelize.models.Product,
          where: {
            categoryId: {
              [Op.in]: await this.getChildIds(this.id)
            }
          },
          attributes: []
        }],
        where: {
          createdAt: { [Op.gte]: startDate }
        }
      });

      return {
        views,
        products,
        sales: sales || 0,
        timeframe
      };
    }

    // Check if category is root category
    isRoot() {
      return this.parentId === null;
    }

    // Check if category has children
    async hasChildren() {
      const childrenCount = await sequelize.models.Category.count({
        where: { parentId: this.id, isActive: true }
      });

      return childrenCount > 0;
    }

    // Get category full name (with parent hierarchy)
    async getFullName() {
      const parents = await this.getParents();
      const names = [...parents.map(p => p.name), this.name];
      return names.join(' > ');
    }

    // Get category URL
    getUrl() {
      return `/categories/${this.slug}`;
    }

    // Check if category is active
    isActive() {
      return this.isActive;
    }

    // Format category data for API response
    toJSON() {
      const values = super.toJSON();

      // Add computed fields
      values.slug = this.slug;
      values.url = this.getUrl();
      values.isRoot = this.isRoot();
      values.level = this.level;
      values.fullName = this.fullName;
      values.hasChildren = this.hasChildren;
      values.primaryImage = this.images?.find(img => img.isPrimary);

      return values;
    }
  }

  Category.init({
    id: {
      type: DataTypes.UUID,
      defaultValue: uuidv4,
      primaryKey: true,
      allowNull: false
    },
    name: {
      type: DataTypes.STRING,
      allowNull: false,
      validate: {
        notEmpty: {
          msg: 'Category name is required'
        },
        len: {
          args: [2, 100],
          msg: 'Category name must be between 2 and 100 characters'
        }
      }
    },
    slug: {
      type: DataTypes.STRING,
      allowNull: true,
      unique: {
        msg: 'Category slug already exists'
      }
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [0, 1000],
          msg: 'Description cannot exceed 1000 characters'
        }
      }
    },
    shortDescription: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [0, 255],
          msg: 'Short description cannot exceed 255 characters'
        }
      }
    },
    parentId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'Categories',
        key: 'id'
      }
    },
    sortOrder: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Sort order cannot be negative'
        }
      }
    },
    icon: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [0, 100],
          msg: 'Icon name cannot exceed 100 characters'
        }
      }
    },
    image: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isUrl: {
          msg: 'Please provide a valid image URL'
        }
      }
    },
    banner: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        isUrl: {
          msg: 'Please provide a valid banner URL'
        }
      }
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    isFeatured: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      allowNull: false
    },
    isMenuItem: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false
    },
    productCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'Product count cannot be negative'
        }
      }
    },
    viewCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
      allowNull: false,
      validate: {
        min: {
          args: 0,
          msg: 'View count cannot be negative'
        }
      }
    },
    seoTitle: {
      type: DataTypes.STRING,
      allowNull: true,
      validate: {
        len: {
          args: [0, 60],
          msg: 'SEO title must be 60 characters or less'
        }
      }
    },
    seoDescription: {
      type: DataTypes.TEXT,
      allowNull: true,
      validate: {
        len: {
          args: [0, 160],
          msg: 'SEO description must be 160 characters or less'
        }
      }
    },
    seoKeywords: {
      type: DataTypes.JSON,
      defaultValue: [],
      allowNull: false
    },
    metadata: {
      type: DataTypes.JSON,
      defaultValue: {},
      allowNull: false
    },
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false
    },
    deletedAt: {
      type: DataTypes.DATE,
      allowNull: true
    }
  }, {
    sequelize,
    modelName: 'Category',
    tableName: 'Categories',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        unique: true,
        fields: ['slug']
      },
      {
        fields: ['parentId']
      },
      {
        fields: ['isActive']
      },
      {
        fields: ['isFeatured']
      },
      {
        fields: ['isMenuItem']
      },
      {
        fields: ['sortOrder']
      },
      {
        fields: ['productCount']
      },
      {
        fields: ['viewCount']
      },
      {
        fields: ['createdAt']
      }
    ]
  });

  // Hooks
  Category.beforeCreate(async (category) => {
    // Generate slug
    category.slug = category.generateSlug();

    // Set SEO defaults
    if (!category.seoTitle) {
      category.seoTitle = category.name;
    }

    if (!category.seoDescription) {
      category.seoDescription = category.shortDescription || category.description?.substring(0, 160);
    }
  });

  Category.beforeUpdate(async (category) => {
    if (category.changed('name') && !category.changed('slug')) {
      category.slug = category.generateSlug();
    }

    if (category.changed('name') && !category.changed('seoTitle')) {
      category.seoTitle = category.name;
    }

    if ((category.changed('description') || category.changed('shortDescription')) && !category.changed('seoDescription')) {
      category.seoDescription = category.shortDescription || category.description?.substring(0, 160);
    }
  });

  Category.afterCreate(async (category) => {
    // Update parent category children count if applicable
    if (category.parentId) {
      await sequelize.models.Category.increment('childrenCount', {
        where: { id: category.parentId }
      });
    }
  });

  Category.afterDestroy(async (category) => {
    // Update parent category children count if applicable
    if (category.parentId) {
      await sequelize.models.Category.decrement('childrenCount', {
        where: { id: category.parentId }
      });
    }
  });

  return Category;
};
