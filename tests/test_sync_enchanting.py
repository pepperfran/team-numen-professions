import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("sync_enchanting", pathlib.Path(__file__).resolve().parents[1] / "scripts" / "sync-enchanting.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)

def recipes(n=10):
    return [{"id":i+1,"name":f"Recipe {i+1}"} for i in range(n)]

def profile(entries=None):
    return {"character":{"slug":"pepper-fran"},"primaries":[{"profession":{"id":333,"name":"Enchanting"},"tiers":[{"skill_points":300,"max_skill_points":300,"known_recipes":recipes() if entries is None else entries}]}]}

def member(first,last,level=60):
    return {"character":{"name":first,"surname":last,"slug":(first+"-"+last).lower(),"level":level}}

def manual():
    return {"schema":1,"character":"Pepper Fran","profession":"Enchanting","exportedAt":"2026-12-30T00:00:00Z","recipes":[{"id":r["id"]+100,"name":r["name"],"category":"Reagents","reagents":[{"id":10940,"name":"Strange Dust","quantity":1,"alternatives":[]}]} for r in recipes()]}

class FakeClient:
    def get(self, endpoint, namespace="profile", stage=""):
        if endpoint == "/data/wow/guild/team-numen":
            return {"name":"Team nuMen"}
        if endpoint.endswith("/roster"):
            return {"members":[member("Pepper","Fran"),member("Vex","Rokari"),member("Other","Player"),member("Private","Player"),member("Low","Level",5),member("Missing","Data")]}
        if endpoint.endswith("pepper-fran/professions"):
            return profile()
        if endpoint.endswith("vex-rokari/professions"):
            data=profile(recipes(11))
            data["character"]["slug"]="vex-rokari"
            return data
        if endpoint.endswith("other-player/professions"):
            return {"character":{"slug":"other-player"},"primaries":[]}
        if endpoint.endswith("private-player/professions") or endpoint.endswith("low-level/professions"):
            raise sync.APIStatus(403,stage)
        if endpoint.endswith("missing-data/professions"):
            return {"primaries":[{"profession":{"id":333},"skill_points":300,"max_skill_points":300}]}
        if endpoint.startswith("/data/wow/recipe/"):
            rid=int(endpoint.rsplit("/",1)[1])
            return {"id":rid,"reagents":[{"reagent":{"id":10940,"name":"Strange Dust"},"quantity":1}]}
        raise AssertionError("Unexpected endpoint")

class TestSync(unittest.TestCase):
    def test_map_csv(self):
        self.assertEqual(sync.parse_map(b"ID,Spell,SkillLine\n1,101,333\n2,0,333\n"),{1:101})
        with self.assertRaises(sync.SyncError):sync.parse_map(b"ID,Spell\n1,101\n1,102\n")
    def test_roster_identity(self):
        with self.assertRaises(sync.SyncError):sync.parse_roster({"name":"Other guild"},{"members":[member("Pepper","Fran")]})
        self.assertEqual(sync.parse_roster({"name":"Team nuMen"},{"members":[member("Other","Player")]})[0]["character"],"Other Player")
    def test_known_recipes_are_explicit(self):
        self.assertIsNone(sync.read_enchanting({"primaries":[]}))
        with self.assertRaises(sync.SyncError):sync.read_enchanting({"primaries":[{"profession":{"id":333},"skill_points":300,"max_skill_points":300}]})
        self.assertEqual(len(sync.read_enchanting(profile([]))["recipes"]),0)
    def test_mapping_requires_verified_spell_ids(self):
        ench=sync.read_enchanting(profile())
        self.assertEqual(sync.check_mapping(ench,manual(),{i:i+100 for i in range(1,11)}),10)
        with self.assertRaises(sync.SyncError):sync.check_mapping(ench,manual(),{i:i for i in range(1,11)})
    def test_missing_reagents_unknown(self):
        self.assertIsNone(sync.material_list({}))
        self.assertEqual(sync.material_list({"reagents":[]}),[])
        self.assertIsNone(sync.material_list({"reagents":[{"quantity":1}]}))
    def test_guild_sync_only_public_enchanters_and_real_mapped_spell_ids(self):
        result=sync.build_catalogue(FakeClient(),{i:i+100 for i in range(1,11)},[manual()])
        self.assertEqual([x["character"] for x in result["characters"]],["Pepper Fran","Vex Rokari"])
        self.assertEqual(result["sync"]["verifiedMappingPairs"],10)
        self.assertEqual(result["sync"]["unavailableProfiles"],2)
        self.assertEqual(result["sync"]["incompleteProfiles"],1)
        self.assertEqual(result["sync"]["unmappedRecipeIds"],1)
        self.assertEqual(result["sync"]["uniqueRecipes"],10)
        self.assertEqual(result["characters"][0]["recipes"][0]["id"],101)
        self.assertEqual(result["characters"][0]["source"],"Blizzard API")
    def test_unavailable_profile_never_restored_from_manual(self):
        p=manual()
        p["character"]="Private Player"
        result=sync.build_catalogue(FakeClient(),{i:i+100 for i in range(1,12)},[manual(),p])
        self.assertNotIn("Private Player",[x["character"] for x in result["characters"]])
    def test_unexpected_api_failure_aborts(self):
        class Broken(FakeClient):
            def get(self,endpoint,namespace="profile",stage=""):
                if endpoint.endswith("vex-rokari/professions"):
                    raise sync.APIStatus(503,stage)
                return super().get(endpoint,namespace,stage)
        with self.assertRaises(sync.APIStatus):
            sync.build_catalogue(Broken(),{i:i+100 for i in range(1,12)},[manual()])

    def test_multi_profession_requests_each_character_once_and_isolates_recipes(self):
        class Multi(FakeClient):
            def __init__(self):
                self.calls=[]
            def get(self,endpoint,namespace="profile",stage=""):
                self.calls.append(endpoint)
                result=super().get(endpoint,namespace,stage)
                if endpoint.endswith("pepper-fran/professions") or endpoint.endswith("vex-rokari/professions"):
                    result["primaries"].append({"profession":{"id":202,"name":"Engineering"},"tiers":[
                        {"skill_points":225,"max_skill_points":300,"known_recipes":[{"id":21,"name":"Solid Blasting Powder"},{"id":22,"name":"Dense Dynamite"}]}
                    ]})
                return result
        client=Multi()
        result=sync.build_professions(client,{**{i:i+100 for i in range(1,12)},21:201,22:202},[manual()])
        self.assertEqual(result["schema"],2)
        ench,eng=result["professions"][:2]
        self.assertEqual(ench["profession"],"Enchanting")
        self.assertEqual(eng["profession"],"Engineering")
        self.assertEqual(eng["sync"]["uniqueRecipes"],2)
        self.assertEqual(eng["sync"]["incompleteProfiles"],0)
        self.assertEqual(ench["sync"]["incompleteProfiles"],1)
        self.assertEqual(eng["sync"]["syncedAt"],ench["sync"]["syncedAt"])
        self.assertEqual([x["character"] for x in eng["characters"]],["Pepper Fran","Vex Rokari"])
        self.assertEqual(eng["characters"][0]["skill"],225)
        self.assertEqual({r["category"] for r in eng["characters"][0]["recipes"]},{"Components","Explosives"})
        self.assertEqual(set(r["id"] for r in eng["characters"][0]["recipes"]),{201,202})
        self.assertEqual(client.calls.count("/profile/wow/character/pepper-fran/professions"),1)
        self.assertEqual(client.calls.count("/profile/wow/character/vex-rokari/professions"),1)
        self.assertEqual(client.calls.count("/data/wow/recipe/21"),1)
    def test_engineering_empty_catalogue_is_not_inferred_from_manual_enchanting(self):
        result=sync.build_professions(FakeClient(),{i:i+100 for i in range(1,12)},[manual()])
        self.assertEqual(result["professions"][1]["characters"],[])
        self.assertEqual(result["professions"][1]["sync"]["uniqueRecipes"],0)

    def test_all_crafting_and_cooking_only(self):
        class All(FakeClient):
            def get(self,endpoint,namespace="profile",stage=""):
                data=super().get(endpoint,namespace,stage)
                if endpoint.endswith("pepper-fran/professions"):
                    for i,(p,pid) in enumerate(sync.PROFESSIONS.items()):
                        if p=="Enchanting": continue
                        group="secondaries" if p=="Cooking" else "primaries"
                        data.setdefault(group,[]).append({"profession":{"id":pid,"name":p},"skill_points":100,"max_skill_points":300,"known_recipes":[{"id":30+i,"name":p+" Recipe"}]})
                    for p,pid in [("Mining",186),("Herbalism",182),("Skinning",393),("Fishing",356),("First Aid",129)]:
                        group="secondaries" if p in ("Fishing","First Aid") else "primaries"
                        data.setdefault(group,[]).append({"profession":{"id":pid,"name":p},"skill_points":100,"max_skill_points":300,"known_recipes":[{"id":99,"name":"Excluded"}]})
                return data
        result=sync.build_professions(All(),{**{i:i+100 for i in range(1,12)},**{i:i+100 for i in range(30,37)}},[manual()])
        expected={"Alchemy","Blacksmithing","Enchanting","Engineering","Leatherworking","Tailoring","Cooking"}
        self.assertEqual({p["profession"] for p in result["professions"]},expected)
        for catalog in result["professions"]:
            self.assertTrue(catalog["characters"])
            self.assertTrue(all(c["profession"]==catalog["profession"] for c in catalog["characters"]))
    def test_pepper_can_leave_without_blocking_sync(self):
        class NoPepper(FakeClient):
            def get(self,endpoint,namespace="profile",stage=""):
                if endpoint.endswith("/roster"):
                    return {"members":[member("Vex","Rokari")]}
                return super().get(endpoint,namespace,stage)
        result=sync.build_professions(NoPepper(),{i:i+100 for i in range(1,12)},[manual()])
        self.assertEqual([c["character"] for c in result["professions"][0]["characters"]],["Vex Rokari"])
        self.assertEqual(result["professions"][0]["sync"]["verifiedMappingPairs"],10)
    def test_no_live_enchanter_static_verification_publishes_empty_enchanting(self):
        class NoEnchanting(FakeClient):
            def get(self,endpoint,namespace="profile",stage=""):
                if endpoint.endswith("/roster"):
                    return {"members":[member("Other","Player")]}
                if endpoint.startswith("/data/wow/recipe/"):
                    rid=int(endpoint.rsplit("/",1)[1])
                    return {"id":rid,"name":f"Recipe {rid}"}
                return super().get(endpoint,namespace,stage)
        result=sync.build_professions(NoEnchanting(),{i:i+100 for i in range(1,11)},[manual()])
        self.assertEqual(result["professions"][0]["characters"],[])
        self.assertEqual(result["professions"][0]["sync"]["verifiedMappingPairs"],10)

if __name__=="__main__":
    unittest.main()
