package middleware

import (
	"container/list"
	"crypto/sha256"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"
)

const (
	numCacheShards   = 64
	shardMask        = numCacheShards - 1
	maxEntriesPerBin = 256 // 64 * 256 = 16,384 cached tokens max
	defaultTokenTTL  = 60 * time.Second
)

type cacheEntry struct {
	key       [32]byte
	user      *User
	expiresAt time.Time
}

type lruShard struct {
	mu    sync.Mutex
	ll    *list.List
	items map[[32]byte]*list.Element
	cap   int
}

type TokenCache struct {
	shards [numCacheShards]*lruShard
	group  singleflight.Group
	ttl    time.Duration
}

func NewTokenCache(ttl time.Duration) *TokenCache {
	if ttl <= 0 {
		ttl = defaultTokenTTL
	}
	tc := &TokenCache{ttl: ttl}
	for i := 0; i < numCacheShards; i++ {
		tc.shards[i] = &lruShard{
			ll:    list.New(),
			items: make(map[[32]byte]*list.Element, maxEntriesPerBin),
			cap:   maxEntriesPerBin,
		}
	}
	return tc
}

func hashToken(jwt string) [32]byte {
	return sha256.Sum256([]byte(jwt))
}

func (tc *TokenCache) shardFor(key [32]byte) *lruShard {
	return tc.shards[key[0]&shardMask]
}

func (tc *TokenCache) Get(jwt string) (*User, bool) {
	key := hashToken(jwt)
	s := tc.shardFor(key)

	s.mu.Lock()
	defer s.mu.Unlock()

	ele, ok := s.items[key]
	if !ok {
		return nil, false
	}

	entry := ele.Value.(*cacheEntry)
	if time.Now().After(entry.expiresAt) {
		s.ll.Remove(ele)
		delete(s.items, key)
		return nil, false
	}

	s.ll.MoveToFront(ele)
	return entry.user, true
}

func (tc *TokenCache) Set(jwt string, user *User) {
	key := hashToken(jwt)
	s := tc.shardFor(key)

	s.mu.Lock()
	defer s.mu.Unlock()

	if ele, ok := s.items[key]; ok {
		s.ll.MoveToFront(ele)
		entry := ele.Value.(*cacheEntry)
		entry.user = user
		entry.expiresAt = time.Now().Add(tc.ttl)
		return
	}

	if s.ll.Len() >= s.cap {
		oldest := s.ll.Back()
		if oldest != nil {
			s.ll.Remove(oldest)
			delete(s.items, oldest.Value.(*cacheEntry).key)
		}
	}

	ele := s.ll.PushFront(&cacheEntry{
		key:       key,
		user:      user,
		expiresAt: time.Now().Add(tc.ttl),
	})
	s.items[key] = ele
}

func (tc *TokenCache) Invalidate(jwt string) {
	key := hashToken(jwt)
	s := tc.shardFor(key)

	s.mu.Lock()
	defer s.mu.Unlock()

	if ele, ok := s.items[key]; ok {
		s.ll.Remove(ele)
		delete(s.items, key)
	}
}

// GetOrVerify deduplicates concurrent cache misses for the same JWT via singleflight.
func (tc *TokenCache) GetOrVerify(jwt string, verifyFn func(string) (*User, error)) (*User, error) {
	if u, ok := tc.Get(jwt); ok {
		return u, nil
	}

	// Key singleflight by hex hash so raw tokens don't stay in flight map keys
	key := hashToken(jwt)
	sfKey := string(key[:])

	val, err, _ := tc.group.Do(sfKey, func() (interface{}, error) {
		if u, ok := tc.Get(jwt); ok {
			return u, nil
		}
		u, err := verifyFn(jwt)
		if err != nil {
			return nil, err
		}
		tc.Set(jwt, u)
		return u, nil
	})
	if err != nil {
		return nil, err
	}
	return val.(*User), nil
}