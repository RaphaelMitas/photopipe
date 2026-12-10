use crate::defaults;
use objc2::rc::Retained;
use objc2_foundation::NSUserDefaults;
use serde::{Deserialize, Serialize};

const KEY: &str = "agentAccess";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum See {
    #[default]
    Off,
    Details,
    Descriptions,
    Pictures,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Act {
    #[default]
    Off,
    Cull,
    Everything,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Access {
    pub see: See,
    pub act: Act,
}

pub struct AccessStore {
    defaults: Retained<NSUserDefaults>,
}

impl AccessStore {
    pub fn load(suite: Option<&str>) -> Self {
        AccessStore {
            defaults: defaults::open(suite),
        }
    }

    pub fn get(&self) -> Access {
        defaults::read(&self.defaults, KEY).unwrap_or_default()
    }

    pub fn set(&self, access: Access) {
        defaults::write(&self.defaults, KEY, &access);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::defaults::{remove_suite, test_suite};

    #[test]
    fn access_starts_off_and_survives_a_relaunch() {
        let suite = test_suite("agent-access");
        let store = AccessStore::load(Some(&suite));
        assert_eq!(store.get().see, See::Off);

        let pictures = Access {
            see: See::Pictures,
            act: Act::Cull,
        };
        store.set(pictures);
        assert_eq!(AccessStore::load(Some(&suite)).get(), pictures);

        AccessStore::load(Some(&suite)).set(Access::default());
        assert_eq!(
            store.get().see,
            See::Off,
            "a change made elsewhere reaches this store"
        );
        remove_suite(&suite);
    }
}
