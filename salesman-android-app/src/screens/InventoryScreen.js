import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  SectionList,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  TouchableOpacity,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import ScreenHeader from '../components/ScreenHeader';
import { catalogAPI } from '../services/api';
import { KIND_FILTERS, DEFAULT_KIND, KIND_ICON, groupByCategory } from '../constants/catalogue';

/**
 * What the merchant sells, as the salesman sees it.
 *
 * Reads the same catalogue endpoint the order screen does, so parts, labour
 * and bundles arrive already priced — a bundle's discount and how many of it
 * the parts on hand allow are the server's arithmetic, not this screen's.
 */
export default function InventoryScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ products: 0, services: 0, bundles: 0 });
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState(DEFAULT_KIND);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const searchDebounce = useRef(null);

  const fetchCatalog = useCallback(async () => {
    try {
      const res = await catalogAPI.list();
      setItems(res.data.items || []);
      setCounts(res.data.counts || { products: 0, services: 0, bundles: 0 });
    } catch (err) {
      console.warn('Failed to load the catalogue:', err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchCatalog();
  };

  // Filtering is local: the catalogue is one bounded read, so a round-trip per
  // keystroke would be slower and no more correct.
  const handleSearchChange = (value) => {
    setSearchQuery(value);
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
  };

  const visible = items.filter((i) => {
    if (i.kind !== kindFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      i.name.toLowerCase().includes(q) ||
      (i.category && i.category.toLowerCase().includes(q))
    );
  });

  // The server returns category-then-name order, so this only has to find
  // where each run starts.
  const sections = groupByCategory(visible);

  const stockBg = (qty) =>
    qty > 10 ? colors.bgSuccess : qty > 0 ? colors.bgWarning : colors.bgDanger;
  const stockColor = (qty) =>
    qty > 10 ? colors.success : qty > 0 ? colors.warning : colors.danger;

  const renderItem = ({ item }) => (
    <View style={[styles.productCard, { backgroundColor: colors.bgCard }]}>
      <View style={styles.productInfo}>
        <Text style={[styles.productName, { color: colors.text }]}>
          {KIND_ICON[item.kind]} {item.name}
        </Text>
        {item.kind === 'bundle' && item.components?.length > 0 && (
          <Text style={[styles.components, { color: colors.textLight }]} numberOfLines={3}>
            {item.components.map((c) => `${c.name} ×${c.quantity}`).join(', ')}
          </Text>
        )}
        {item.description ? (
          <Text style={[styles.components, { color: colors.textLight }]} numberOfLines={2}>
            {item.description}
          </Text>
        ) : null}

        <View style={styles.meta}>
          <Text style={[styles.price, { color: colors.primary }]}>
            ₹{parseFloat(item.price).toFixed(2)}
          </Text>

          {/* stock === null means not stock-tracked (labour), which is very
              different from none left — so it gets no badge rather than a
              zero one. */}
          {item.stock !== null && (
            <View style={[styles.stockBadge, { backgroundColor: stockBg(item.stock) }]}>
              <Text style={[styles.stockText, { color: stockColor(item.stock) }]}>
                {item.stock > 0
                  ? item.kind === 'bundle'
                    ? `Can build: ${item.stock}`
                    : `Stock: ${item.stock}`
                  : 'Out of Stock'}
              </Text>
            </View>
          )}

          {item.duration_minutes ? (
            <Text style={[styles.duration, { color: colors.textMuted }]}>
              ~{item.duration_minutes} min
            </Text>
          ) : null}
        </View>

        {parseFloat(item.savings || 0) > 0 && (
          <Text style={[styles.saving, { color: colors.success }]}>
            was ₹{parseFloat(item.list_total).toFixed(2)} — saves ₹
            {parseFloat(item.savings).toFixed(2)}
          </Text>
        )}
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
      <ScreenHeader
        title="Catalogue"
        subtitle={`${counts.products} parts · ${counts.services} services · ${counts.bundles} bundles`}
      />

      <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
        Search by name or category
      </Text>
      <View style={styles.searchRow}>
        <TextInput
          style={[styles.searchInput, { backgroundColor: colors.bgCard, borderColor: colors.border, color: colors.text }]}
          accessibilityLabel="Search by name or category"
          value={searchQuery}
          onChangeText={handleSearchChange}
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity style={styles.clearBtn} onPress={() => handleSearchChange('')}>
            <Text style={[styles.clearBtnText, { color: colors.textLight }]}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.kindFilterRow}>
        {KIND_FILTERS.map((f) => (
          <TouchableOpacity
            key={f.key}
            onPress={() => setKindFilter(f.key)}
            style={[
              styles.kindChip,
              {
                backgroundColor: kindFilter === f.key ? colors.bgPrimaryLight : colors.bgSecondary,
                borderColor: kindFilter === f.key ? colors.borderPrimary : colors.border,
              },
            ]}
            accessibilityLabel={`Show ${f.label}`}
          >
            <Text
              style={[
                styles.kindChipText,
                { color: kindFilter === f.key ? colors.primary : colors.textMuted },
              ]}
            >
              {f.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(item) => `${item.kind}-${item.id}`}
        renderItem={renderItem}
        renderSectionHeader={({ section }) => (
          <Text style={[styles.sectionHeader, { color: colors.textMuted, backgroundColor: colors.bg }]}>
            {section.title}
          </Text>
        )}
        stickySectionHeadersEnabled
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
        }
        // Clear the tab bar and the gesture pill below it.
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 32 }]}
        ListEmptyComponent={
          <View style={[styles.center, { backgroundColor: colors.bg }]}>
            <Text style={[styles.emptyText, { color: colors.textLight }]}>
              {searchQuery ? 'Nothing matches that' : 'Nothing here yet'}
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  inputLabel: { fontSize: 13, fontWeight: '600', marginHorizontal: 16, marginBottom: 6, marginTop: 12 },
  searchRow: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 8 },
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
  clearBtn: { padding: 10, marginLeft: 4 },
  clearBtnText: { fontSize: 16, color: '#94a3b8', fontWeight: '600' },
  kindFilterRow: { flexDirection: 'row', gap: 6, marginHorizontal: 16, marginBottom: 4 },
  kindChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  kindChipText: { fontSize: 12, fontWeight: '600' },
  list: { padding: 16 },
  sectionHeader: {
    fontSize: 12, fontWeight: '700', textTransform: 'uppercase',
    letterSpacing: 0.6, paddingVertical: 6, marginBottom: 2,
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
  productInfo: { flex: 1 },
  productName: { fontSize: 16, fontWeight: '600', color: '#0f172a' },
  category: { fontSize: 13, color: '#94a3b8', marginTop: 2 },
  components: { fontSize: 12, color: '#94a3b8', marginTop: 4, fontStyle: 'italic' },
  meta: { flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 12, flexWrap: 'wrap' },
  price: { fontSize: 17, fontWeight: '700', color: '#6366f1' },
  stockBadge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20 },
  stockText: { fontSize: 12, fontWeight: '600' },
  duration: { fontSize: 12, fontWeight: '500' },
  saving: { fontSize: 12, fontWeight: '600', marginTop: 6 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 60 },
  emptyText: { color: '#94a3b8', fontSize: 15 },
});
