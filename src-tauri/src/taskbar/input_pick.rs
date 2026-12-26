//! The input language picker's rules (input.rs `taskbar_ime_layouts`, `taskbar_ime_select`), kept free of Windows' API so they are
//! tested on any machine: which of Windows' input profiles the list shows, in which order, under which names, which one is marked
//! as the one in front, and which keyboard layout a choice may ask for.

/// One input profile as Windows lists it (text services' `EnumProfiles`), with what the picker needs from it.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Profile {
    /// The keyboard layout (HKL) a choice asks the app in front for.
    pub hkl: usize,
    pub langid: u16,
    /// An input method (Microsoft IME, Pinyin) rather than a plain keyboard layout.
    pub method: bool,
    /// Turned on for the user.
    pub enabled: bool,
    /// A keyboard layout an input method of its language stands in for (Japanese's 0x04110411 under Microsoft IME): not listed.
    pub substituted: bool,
}

/// The profiles the picker lists, in Windows' order, as (index in `profiles`, layout a choice asks for): enabled, not stood in
/// for, with a layout Windows has loaded (`installed`), each plain layout once. An input method without a layout of its own (hkl
/// 0) takes its language's loaded one.
pub(crate) fn listed(profiles: &[Profile], installed: &[usize]) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    for (i, p) in profiles.iter().enumerate() {
        if !p.enabled || p.substituted {
            continue;
        }
        let hkl = if p.hkl != 0 { Some(p.hkl) } else { installed.iter().copied().find(|h| h & 0xffff == usize::from(p.langid)) };
        let Some(hkl) = hkl.filter(|h| installed.contains(h)) else { continue };
        if !p.method && out.iter().any(|&(j, h)| !profiles[j].method && h == hkl) {
            continue;
        }
        out.push((i, hkl));
    }
    out
}

/// The registry name of a plain keyboard layout (`Keyboard Layouts\<KLID>`), for its name; None for a layout Windows names by a
/// layout id (high word 0xF000 and up) and for an old input method's (0xE000), which Crest does not name.
pub(crate) fn klid(hkl: usize) -> Option<String> {
    let device = (hkl >> 16) & 0xffff;
    (device & 0xe000 != 0xe000).then(|| format!("{device:08X}"))
}

/// Where `locale` ("ja-JP") stands in the user's language list (`Control Panel\International\User Profile\Languages`: "ja",
/// "en-US", "zh-Hans-CN"), None when it is not in it. A tag without a region stands for every region of its language.
pub(crate) fn rank(locale: &str, languages: &[String]) -> Option<usize> {
    let parts = |t: &str| {
        let t = t.to_ascii_lowercase();
        let mut it = t.split('-');
        let lang = it.next().unwrap_or("").to_owned();
        let region = it.filter(|p| p.len() == 2 || (p.len() == 3 && p.bytes().all(|b| b.is_ascii_digit()))).next_back().map(str::to_owned);
        (lang, region)
    };
    let (lang, region) = parts(locale);
    languages.iter().position(|t| {
        let (l, r) = parts(t);
        l == lang && (r.is_none() || r == region)
    })
}

/// The list in the order of the user's language list (stable: the profiles of one language keep Windows' order), languages not
/// in it last. `locale` gives a profile's locale name.
pub(crate) fn ordered<T>(mut list: Vec<T>, locale: impl Fn(&T) -> String, languages: &[String]) -> Vec<T> {
    list.sort_by_key(|p| rank(&locale(p), languages).unwrap_or(usize::MAX));
    list
}

/// The names the rows show: the language's own name ("日本語"), with its region ("英語 (米国)") where two rows of different
/// regions would read the same. `names` gives (language name, language and region name) per row, `langids` its language id.
pub(crate) fn row_names(names: &[(String, String)], langids: &[u16]) -> Vec<String> {
    names
        .iter()
        .enumerate()
        .map(|(i, (short, long))| {
            let clash = names.iter().enumerate().any(|(j, (s, _))| j != i && s == short && langids[j] != langids[i]);
            if clash { long.clone() } else { short.clone() }
        })
        .collect()
}

/// The row marked as the one in front, among the rows' (language id, layout): the first with the front thread's layout, else the
/// first of its language; None when the list has neither.
pub(crate) fn active(rows: &[(u16, usize)], front_hkl: usize) -> Option<usize> {
    rows.iter().position(|&(_, h)| h == front_hkl).or_else(|| rows.iter().position(|&(l, _)| usize::from(l) == front_hkl & 0xffff))
}

/// The layout a choice names, read from the page ("0x04110411" or "04110411"), only when Windows has it loaded: the page cannot
/// ask an app for anything else.
pub(crate) fn chosen(key: &str, installed: &[usize]) -> Option<usize> {
    let hex = key.strip_prefix("0x").unwrap_or(key);
    if hex.is_empty() || hex.len() > 16 {
        return None;
    }
    usize::from_str_radix(hex, 16).ok().filter(|h| *h != 0 && installed.contains(h))
}

/// A layout as the page names it: the key `chosen` reads back.
pub(crate) fn key_of(hkl: usize) -> String {
    format!("{hkl:#x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    const JA: usize = 0x0411_0411;
    const KO: usize = 0x0412_0412;
    const US: usize = 0x0409_0409;
    const UK: usize = 0x0809_0809;

    fn p(hkl: usize, langid: u16, method: bool) -> Profile {
        Profile { hkl, langid, method, enabled: true, substituted: false }
    }

    #[test]
    fn the_picker_lists_what_windows_has_turned_on() {
        let profiles = vec![
            p(JA, 0x0411, true),
            Profile { substituted: true, ..p(JA, 0x0411, false) },
            p(KO, 0x0412, true),
            Profile { enabled: false, ..p(US, 0x0409, false) },
            // A Korean input method without a layout of its own takes its language's.
            p(0, 0x0412, true),
            // A layout Windows has not loaded.
            p(UK, 0x0809, false),
        ];
        assert_eq!(listed(&profiles, &[JA, KO]), vec![(0, JA), (2, KO), (4, KO)]);
        // A plain layout is listed once.
        assert_eq!(listed(&[p(US, 0x0409, false), p(US, 0x0409, false)], &[US]), vec![(0, US)]);
        // Nothing loaded, nothing listed.
        assert!(listed(&profiles, &[]).is_empty());
    }

    #[test]
    fn a_plain_layout_has_its_registry_name() {
        assert_eq!(klid(US).as_deref(), Some("00000409"));
        assert_eq!(klid(0x0809_0409).as_deref(), Some("00000809"));
        assert_eq!(klid(0xf002_0409), None);
        assert_eq!(klid(0xe001_0411), None);
    }

    #[test]
    fn the_rows_follow_the_users_language_list() {
        let langs: Vec<String> = ["ko", "ja", "en-US"].map(String::from).to_vec();
        assert_eq!(rank("ja-JP", &langs), Some(1));
        assert_eq!(rank("en-US", &langs), Some(2));
        assert_eq!(rank("en-GB", &langs), None);
        assert_eq!(rank("zh-CN", &["zh-Hans-CN".to_owned()]), Some(0));
        assert_eq!(rank("zh-TW", &["zh-Hans-CN".to_owned()]), None);
        assert_eq!(rank("es-419", &["es-419".to_owned()]), Some(0));
        let order = ordered(vec!["en-GB", "ja-JP", "en-US", "ko-KR"], |s| s.to_string(), &langs);
        assert_eq!(order, vec!["ko-KR", "ja-JP", "en-US", "en-GB"]);
    }

    #[test]
    fn a_name_shows_its_region_only_when_two_read_the_same() {
        let n = |a: &str, b: &str| (a.to_owned(), b.to_owned());
        assert_eq!(row_names(&[n("日本語", "日本語 (日本)"), n("韓国語", "韓国語 (大韓民国)")], &[0x0411, 0x0412]), vec!["日本語", "韓国語"]);
        assert_eq!(row_names(&[n("英語", "英語 (米国)"), n("英語", "英語 (英国)")], &[0x0409, 0x0809]), vec!["英語 (米国)", "英語 (英国)"]);
        // Two input methods of one language keep its plain name.
        assert_eq!(row_names(&[n("中国語", "中国語 (中国)"), n("中国語", "中国語 (中国)")], &[0x0804, 0x0804]), vec!["中国語", "中国語"]);
    }

    #[test]
    fn the_row_in_front_is_marked() {
        let list = [(0x0411, JA), (0x0412, KO)];
        assert_eq!(active(&list, KO), Some(1));
        assert_eq!(active(&list, JA), Some(0));
        // Another layout of a listed language: that language's row.
        assert_eq!(active(&list, 0xe001_0411), Some(0));
        assert_eq!(active(&list, US), None);
    }

    #[test]
    fn a_choice_names_only_a_loaded_layout() {
        assert_eq!(chosen("0x4110411", &[JA, KO]), Some(JA));
        assert_eq!(chosen(&key_of(KO), &[JA, KO]), Some(KO));
        assert_eq!(chosen("04120412", &[JA, KO]), Some(KO));
        assert_eq!(chosen(&key_of(US), &[JA, KO]), None);
        for bad in ["", "0x", "zz", "0x0", "-1", "0x11111111111111111"] {
            assert_eq!(chosen(bad, &[JA, KO, 0]), None, "{bad}");
        }
    }
}
