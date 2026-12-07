//! JAgentDesk (ADR-0088): [`Rare`], a layer field that is usually at its default, kept out of line.
//!
//! A large page holds hundreds of thousands of [`crate::Node`]s, and most of their stroke, style,
//! child-layout, grid, export, prototype, dev and plugin fields are at their defaults. Inline they
//! made a node 1,400 bytes; a [`Rare`] is one pointer, and allocates only once the field is set. Reading it gives the value
//! (or the type's default), writing through it allocates; equality, `Debug` and serde see the value,
//! so files and output are unchanged.

use std::fmt;
use std::ops::{Deref, DerefMut};

use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// A shared default value for [`Rare`] to hand out while unset.
pub trait RareDefault: Default + 'static {
    fn default_ref() -> &'static Self;
}

/// Implements [`RareDefault`] with one lazily built static default per type.
#[macro_export]
macro_rules! rare_default {
    ($($t:ty),* $(,)?) => {$(
        impl $crate::rare::RareDefault for $t {
            #[inline]
            fn default_ref() -> &'static Self {
                static DEFAULT: std::sync::LazyLock<$t> = std::sync::LazyLock::new(<$t>::default);
                &DEFAULT
            }
        }
    )*};
}

/// Implements [`RareDefault`] with a plain static built from a constant (`Type = expr`): reading an
/// unset field is then a load of a fixed address, with no lazy-init check. For the fields drawing
/// reads on every layer (strokes, effects); the constant must equal `Type::default()` (tested).
#[macro_export]
macro_rules! rare_default_const {
    ($($t:ty = $e:expr),* $(,)?) => {$(
        impl $crate::rare::RareDefault for $t {
            #[inline]
            fn default_ref() -> &'static Self {
                static DEFAULT: $t = $e;
                &DEFAULT
            }
        }
    )*};
}

/// `T`, boxed once set and absent (reading as `T::default()`) until then.
pub struct Rare<T>(Option<Box<T>>);

impl<T> Rare<T> {
    /// Unset: reads as the default.
    pub const fn unset() -> Self {
        Self(None)
    }

    /// The value when set (`None`: at the default, nothing to change in place).
    #[inline]
    pub fn if_set(&self) -> Option<&T> {
        self.0.as_deref()
    }

    /// The value to change in place when set, without allocating when it is not.
    pub fn if_set_mut(&mut self) -> Option<&mut T> {
        self.0.as_deref_mut()
    }
}

impl<T: RareDefault + PartialEq> Rare<T> {
    /// `value`, kept out of line unless it is the default.
    pub fn new(value: T) -> Self {
        if value == T::default() { Self(None) } else { Self(Some(Box::new(value))) }
    }

    /// The value, moved out.
    pub fn into_inner(self) -> T {
        self.0.map_or_else(T::default, |b| *b)
    }
}

impl<T: RareDefault + PartialEq> From<T> for Rare<T> {
    fn from(value: T) -> Self {
        Self::new(value)
    }
}

impl<T> Default for Rare<T> {
    fn default() -> Self {
        Self(None)
    }
}

impl<T: Clone> Clone for Rare<T> {
    fn clone(&self) -> Self {
        Self(self.0.clone())
    }
}

impl<T: RareDefault> Deref for Rare<T> {
    type Target = T;

    #[inline]
    fn deref(&self) -> &T {
        self.0.as_deref().unwrap_or_else(|| T::default_ref())
    }
}

impl<T: RareDefault> DerefMut for Rare<T> {
    fn deref_mut(&mut self) -> &mut T {
        self.0.get_or_insert_with(|| Box::new(T::default()))
    }
}

impl<T: RareDefault + PartialEq> PartialEq for Rare<T> {
    fn eq(&self, other: &Self) -> bool {
        **self == **other
    }
}

impl<T: RareDefault + PartialEq> PartialEq<T> for Rare<T> {
    fn eq(&self, other: &T) -> bool {
        **self == *other
    }
}

impl<T: RareDefault + fmt::Debug> fmt::Debug for Rare<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        (**self).fmt(f)
    }
}

impl<T: RareDefault + Serialize> Serialize for Rare<T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        (**self).serialize(s)
    }
}

impl<'de, T: RareDefault + PartialEq + Deserialize<'de>> Deserialize<'de> for Rare<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        T::deserialize(d).map(Self::new)
    }
}

impl<'a, T> IntoIterator for &'a Rare<Vec<T>>
where
    Vec<T>: RareDefault,
{
    type Item = &'a T;
    type IntoIter = std::slice::Iter<'a, T>;

    fn into_iter(self) -> Self::IntoIter {
        (**self).iter()
    }
}

impl<'a, K, V> IntoIterator for &'a Rare<std::collections::BTreeMap<K, V>>
where
    std::collections::BTreeMap<K, V>: RareDefault,
{
    type Item = (&'a K, &'a V);
    type IntoIter = std::collections::btree_map::Iter<'a, K, V>;

    fn into_iter(self) -> Self::IntoIter {
        (**self).iter()
    }
}

/// Iterating mutably changes what is set: an unset list stays unset (nothing to visit).
impl<'a, T> IntoIterator for &'a mut Rare<Vec<T>> {
    type Item = &'a mut T;
    type IntoIter = std::slice::IterMut<'a, T>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.as_deref_mut().map_or_else(Default::default, Vec::as_mut_slice).iter_mut()
    }
}

impl<'a, K, V> IntoIterator for &'a mut Rare<std::collections::BTreeMap<K, V>> {
    type Item = (&'a K, &'a mut V);
    type IntoIter = std::collections::btree_map::IterMut<'a, K, V>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.as_deref_mut().map(std::collections::BTreeMap::iter_mut).unwrap_or_default()
    }
}

impl<T> IntoIterator for Rare<Vec<T>> {
    type Item = T;
    type IntoIter = std::vec::IntoIter<T>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.map(|v| *v).unwrap_or_default().into_iter()
    }
}

impl<K, V> IntoIterator for Rare<std::collections::BTreeMap<K, V>> {
    type Item = (K, V);
    type IntoIter = std::collections::btree_map::IntoIter<K, V>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.map(|m| *m).unwrap_or_default().into_iter()
    }
}

impl<T: RareDefault + PartialEq + FromIterator<A>, A> FromIterator<A> for Rare<T> {
    fn from_iter<I: IntoIterator<Item = A>>(iter: I) -> Self {
        Self::new(iter.into_iter().collect())
    }
}

impl<T> PartialEq<Rare<Vec<T>>> for Vec<T>
where
    Vec<T>: RareDefault + PartialEq,
{
    fn eq(&self, other: &Rare<Vec<T>>) -> bool {
        *self == **other
    }
}

impl<T: RareDefault + fmt::Display> fmt::Display for Rare<T> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        (**self).fmt(f)
    }
}

/// Extending with nothing leaves an unset value unset.
impl<T: RareDefault + Extend<A>, A> Extend<A> for Rare<T> {
    fn extend<I: IntoIterator<Item = A>>(&mut self, iter: I) {
        let mut items = iter.into_iter().peekable();
        if items.peek().is_some() {
            (**self).extend(items);
        }
    }
}

impl<'a, T> IntoIterator for &'a Rare<std::collections::BTreeSet<T>>
where
    std::collections::BTreeSet<T>: RareDefault,
{
    type Item = &'a T;
    type IntoIter = std::collections::btree_set::Iter<'a, T>;

    fn into_iter(self) -> Self::IntoIter {
        (**self).iter()
    }
}

impl<T> IntoIterator for Rare<std::collections::BTreeSet<T>> {
    type Item = T;
    type IntoIter = std::collections::btree_set::IntoIter<T>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.map(|s| *s).unwrap_or_default().into_iter()
    }
}

// JAgentDesk (ADR-0088): an unset field reads exactly what `T::default()` builds, whichever macro
// gave its default (the constants of `rare_default_const!` must not drift from `Default`).
#[cfg(test)]
mod tests {
    use super::{Rare, RareDefault};
    use crate::node::{Annotation, CodeLink, DevResource, Measurement};
    use crate::props::{ChildLayout, Effect, ExportSetting, LayoutGrid, StrokeProps};
    use crate::proto::Interaction;
    use crate::styles::StyleRefs;
    use std::collections::{BTreeMap, BTreeSet};

    fn unset_reads_default<T: RareDefault + PartialEq + std::fmt::Debug>() {
        assert_eq!(*Rare::<T>::unset(), T::default());
        assert!(std::ptr::eq(&*Rare::<T>::unset(), &*Rare::<T>::unset()), "one shared default");
    }

    #[test]
    fn every_rare_default_equals_default() {
        unset_reads_default::<StrokeProps>();
        unset_reads_default::<ChildLayout>();
        unset_reads_default::<StyleRefs>();
        unset_reads_default::<Vec<LayoutGrid>>();
        unset_reads_default::<Vec<ExportSetting>>();
        unset_reads_default::<Vec<Interaction>>();
        unset_reads_default::<BTreeMap<String, String>>();
        unset_reads_default::<String>();
        unset_reads_default::<Vec<Annotation>>();
        unset_reads_default::<Vec<CodeLink>>();
        unset_reads_default::<Vec<DevResource>>();
        unset_reads_default::<Vec<Measurement>>();
        unset_reads_default::<Vec<Effect>>();
        unset_reads_default::<BTreeSet<String>>();
    }
}
