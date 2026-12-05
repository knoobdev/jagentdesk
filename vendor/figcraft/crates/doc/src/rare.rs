//! JAgentDesk (ADR-0088): [`Rare`], a layer field that is usually at its default, kept out of line.
//!
//! A large page holds hundreds of thousands of [`crate::Node`]s, and most of their stroke, style,
//! child-layout and auto-layout fields are at their defaults. Inline they made a node 1,400 bytes;
//! a [`Rare`] is one pointer, and allocates only once the field is set. Reading it gives the value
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
            fn default_ref() -> &'static Self {
                static DEFAULT: std::sync::LazyLock<$t> = std::sync::LazyLock::new(<$t>::default);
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
    pub fn get(&self) -> Option<&T> {
        self.0.as_deref()
    }

    /// The value to change in place when set, without allocating when it is not.
    pub fn get_mut(&mut self) -> Option<&mut T> {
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

impl<'a, T: RareDefault> IntoIterator for &'a Rare<T>
where
    &'a T: IntoIterator,
{
    type Item = <&'a T as IntoIterator>::Item;
    type IntoIter = <&'a T as IntoIterator>::IntoIter;

    fn into_iter(self) -> Self::IntoIter {
        (**self).into_iter()
    }
}
