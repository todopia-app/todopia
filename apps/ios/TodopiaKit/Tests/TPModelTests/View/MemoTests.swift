// Port of apps/android/model/src/test/kotlin/com/todopia/model/view/MemoTest.kt
import Testing
@testable import TPModel

struct MemoTests {
    @Test func recomputesOnlyWhenTheRevisionOrTheKeyChanges() {
        var runs = 0
        let memo = Memo<String, String> {
            runs += 1
            return $0.uppercased()
        }
        #expect(memo.get(1, "a") == "A")
        #expect(memo.get(1, "a") == "A")
        #expect(runs == 1)
        #expect(memo.get(2, "a") == "A")
        #expect(runs == 2)
        #expect(memo.get(2, "b") == "B")
        #expect(runs == 3)
    }

    @Test func theRevisionCacheComputesEachKeyOncePerRevisionAndForgetsThemWhenItMoves() {
        var runs = 0
        let cache = RevisionCache<Int, Int> {
            runs += 1
            return $0 * 2
        }
        #expect([1, 2, 1].map { cache.get(7, $0) } == [2, 4, 2])
        #expect(runs == 2)
        #expect(cache.get(8, 1) == 2)
        #expect(runs == 3)
    }

    @Test func theRevisionCacheHoldsAtMostItsCapacityDroppingTheLeastRecentlyUsed() {
        var runs = 0
        let cache = RevisionCache<Int, Int>(capacity: 2) {
            runs += 1
            return $0
        }
        _ = cache.get(1, 1)
        _ = cache.get(1, 2)
        _ = cache.get(1, 1) // 1 is now the most recent
        _ = cache.get(1, 3) // drops 2
        #expect(runs == 3)
        _ = cache.get(1, 1)
        #expect(runs == 3)
        _ = cache.get(1, 2)
        #expect(runs == 4)
    }
}
