// The few pieces of Rust's `core` that solver.rs uses, for building where the wasm32 library isn't installed.
// A normal build doesn't use this file. It adds nothing to the solver's math.
#![allow(dead_code)]
#[lang = "pointee_sized"] pub trait PointeeSized {}
#[lang = "meta_sized"] pub trait MetaSized: PointeeSized {}
#[lang = "sized"] pub trait Sized: MetaSized {}
#[lang = "legacy_receiver"] pub trait LegacyReceiver {}
impl<T: PointeeSized> LegacyReceiver for &T {}
impl<T: PointeeSized> LegacyReceiver for &mut T {}
#[lang = "copy"] pub trait Copy {}
#[lang = "freeze"] pub unsafe auto trait Freeze {}
#[lang = "unsafe_unpin"] pub unsafe auto trait UnsafeUnpin {}
#[lang = "unpin"] pub auto trait Unpin {}
#[lang = "sync"] pub unsafe auto trait Sync {}
impl<T: PointeeSized> Copy for &T {}
impl<T: PointeeSized> Copy for *mut T {}
impl<T: Copy, const N: usize> Copy for [T; N] {}
impl Copy for u8 {}
macro_rules! plain { ($($t:ty)*) => { $(
    impl Copy for $t {}
    impl PartialEq for $t { fn eq(&self, o: &$t) -> bool { *self == *o } fn ne(&self, o: &$t) -> bool { *self != *o } }
)* } }
plain! { f64 usize u32 bool i32 }
#[lang = "eq"] pub trait PartialEq<R: PointeeSized = Self>: PointeeSized { fn eq(&self, o: &R) -> bool; fn ne(&self, o: &R) -> bool; }
#[lang = "partial_ord"] pub trait PartialOrd<R: PointeeSized = Self>: PartialEq<R> + PointeeSized { fn lt(&self, o: &R) -> bool; fn le(&self, o: &R) -> bool; fn gt(&self, o: &R) -> bool; fn ge(&self, o: &R) -> bool; }
macro_rules! op { ($l:literal $a:ident $f:ident $o:tt $la:literal $aa:ident $fa:ident $oa:tt : $($t:ty)*) => {
    #[lang = $l] pub trait $a<R = Self> { type Output; fn $f(self, r: R) -> Self::Output; }
    #[lang = $la] pub trait $aa<R = Self> { fn $fa(&mut self, r: R); }
    $( impl $a for $t { type Output = $t; fn $f(self, r: $t) -> $t { self $o r } } impl $aa for $t { fn $fa(&mut self, r: $t) { *self $oa r } } )*
} }
op! { "add" Add add + "add_assign" AddAssign add_assign += : f64 usize u32 }
op! { "sub" Sub sub - "sub_assign" SubAssign sub_assign -= : f64 usize u32 }
op! { "mul" Mul mul * "mul_assign" MulAssign mul_assign *= : f64 usize u32 }
op! { "div" Div div / "div_assign" DivAssign div_assign /= : f64 usize u32 }
op! { "rem" Rem rem % "rem_assign" RemAssign rem_assign %= : usize u32 }
#[lang = "neg"] pub trait Neg { type Output; fn neg(self) -> Self::Output; }
impl Neg for f64 { type Output = f64; fn neg(self) -> f64 { -self } }
#[lang = "not"] pub trait Not { type Output; fn not(self) -> Self::Output; }
impl Not for bool { type Output = bool; fn not(self) -> bool { !self } }
macro_rules! ord { ($($t:ty)*) => { $( impl PartialOrd for $t { fn lt(&self, o: &$t) -> bool { *self < *o } fn le(&self, o: &$t) -> bool { *self <= *o } fn gt(&self, o: &$t) -> bool { *self > *o } fn ge(&self, o: &$t) -> bool { *self >= *o } } )* } }
ord! { f64 usize u32 }
#[lang = "index"] pub trait Index<I> { type Output; fn index(&self, i: I) -> &Self::Output; }
#[lang = "index_mut"] pub trait IndexMut<I>: Index<I> { fn index_mut(&mut self, i: I) -> &mut Self::Output; }
impl<T, const N: usize> Index<usize> for [T; N] { type Output = T; fn index(&self, i: usize) -> &T { &self[i] } }
impl<T, const N: usize> IndexMut<usize> for [T; N] { fn index_mut(&mut self, i: usize) -> &mut T { &mut self[i] } }
#[lang = "Option"] pub enum Option<T> { #[lang = "None"] None, #[lang = "Some"] Some(T) }
#[lang = "Range"] pub struct Range<T> { pub start: T, pub end: T }
#[lang = "iterator"] pub trait Iterator { type Item; #[lang = "next"] fn next(&mut self) -> Option<Self::Item>; }
pub trait IntoIterator { type Item; type IntoIter; #[lang = "into_iter"] fn into_iter(self) -> Self::IntoIter; }
impl IntoIterator for Range<usize> { type Item = usize; type IntoIter = Self; fn into_iter(self) -> Self { self } }
impl Iterator for Range<usize> { type Item = usize; fn next(&mut self) -> Option<usize> { if self.start < self.end { let i = self.start; self.start = i + 1; Option::Some(i) } else { Option::None } } }
#[lang = "panic_location"] struct Location { file: &'static str, line: u32, col: u32 }
#[rustc_intrinsic] pub const fn abort() -> !;
#[lang = "panic_bounds_check"] fn outside(_: usize, _: usize) -> ! { abort() }
#[lang = "panic_const_div_by_zero"] fn zero_divide() -> ! { abort() }
#[lang = "panic_const_rem_by_zero"] fn zero_remainder() -> ! { abort() }
#[lang = "panic"] fn panic(_: &'static str) -> ! { abort() }
#[lang = "panic_nounwind"] fn panic_nounwind(_: &'static str) -> ! { abort() }
