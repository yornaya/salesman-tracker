import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  TouchableOpacity,
} from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { inventoryAPI } from '../services/api';

export default function InventoryScreen() {
  const { colors } = useTheme();
  const [products, setProducts] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const searchDebounce = useRef(null);

  const fetchInventory = useCallback(async (searchTerm) => {
    try {
      const params = {};
      if (searchTerm) params.search = searchTerm;
      const res = await inventoryAPI.list(params);
      setProducts(res.data.products || []);
    } catch (err) {
      console.warn('Failed to load inventory:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchInventory();
  }, [fetchInventory]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchInventory(searchQuery);
  };

  const handleSearchChange = (value) => {
    setSearchQuery(value);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    // Clear instantly — no debounce delay
    if (!value) {
      fetchInventory('');
      return;
    }
    searchDebounce.current = setTimeout(() => fetchInventory(value), 300);
  };
  const stockBg = (qty) =>
    qty > 10 ? colors.bgSuccess : qty > 0 ? colors.bgWarning : colors.bgDanger;
  const stockColor = (qty) =>
    qty > 10 ? colors.success : qty > 0 ? colors.warning : colors.danger;

  const renderProduct = ({ item }) => (
    <View style={[styles.productCard, { backgroundColor: colors.bgCard }]}>
      <View style={styles.productInfo}>
        <Text style={[styles.productName, { color: colors.text }]}>{item.product_name}</Text>
        {item.category && <Text style={[styles.category, { color: colors.textLight }]}>{item.category}</Text>}
        <View style={styles.meta}>
          <Text style={[styles.price, { color: colors.primary }]}>₹{parseFloat(item.price).toFixed(2)}</Text>
          <View style={[styles.stockBadge, { backgroundColor: stockBg(item.quantity_available) }]}>
            <Text style={[styles.stockText, { color: stockColor(item.quantity_available) }]}>
              {item.quantity_available > 0 ? `Stock: ${item.quantity_available}` : 'Out of Stock'}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.bg }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.bg }]}>
      <Text style={[styles.heading, { color: colors.text }]}>Available Products</Text>
      <Text style={[styles.subheading, { color: colors.textMuted }]}>Browse your merchant's product catalog</Text>

      <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
        Search products by name or category
      </Text>
      <View style={styles.searchRow}>
        <TextInput
          style={[styles.searchInput, { backgroundColor: colors.bgCard, borderColor: colors.border, color: colors.text }]}
          accessibilityLabel="Search products by name or category"
          value={searchQuery}
          onChangeText={handleSearchChange}
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity
            style={styles.clearBtn}
            onPress={() => handleSearchChange('')}
          >
            <Text style={[styles.clearBtnText, { color: colors.textLight }]}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      <FlatList
        data={products}
        keyExtractor={(item) => item.product_id}
        renderItem={renderProduct}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <View style={[styles.center, { backgroundColor: colors.bg }]}>
            <Text style={[styles.emptyText, { color: colors.textLight }]}>No products available</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
    paddingTop: 16,
  },
  heading: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0f172a',
    paddingHorizontal: 20,
  },
  subheading: {
    fontSize: 14,
    color: '#64748b',
    paddingHorizontal: 20,
    marginBottom: 12,
    marginTop: 4,
  },
  inputLabel: { fontSize: 13, fontWeight: '600', marginHorizontal: 16, marginBottom: 6 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 15,
  },
  clearBtn: {
    padding: 10,
    marginLeft: 4,
  },
  clearBtnText: {
    fontSize: 16,
    color: '#94a3b8',
    fontWeight: '600',
  },
  list: {
    padding: 16,
    paddingBottom: 32,
  },
  productCard: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  productInfo: {
    flex: 1,
  },
  productName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#0f172a',
  },
  category: {
    fontSize: 13,
    color: '#94a3b8',
    marginTop: 2,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    gap: 12,
  },
  price: {
    fontSize: 17,
    fontWeight: '700',
    color: '#6366f1',
  },
  stockBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 20,
  },
  stockText: {
    fontSize: 12,
    fontWeight: '600',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    color: '#94a3b8',
    fontSize: 15,
  },
});
