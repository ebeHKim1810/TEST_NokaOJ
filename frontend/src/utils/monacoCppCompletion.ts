import type { Monaco } from '@monaco-editor/react';

let providerRegistered = false;
let autocompleteEnabledFlag = true;

export function setCppAutocompleteEnabled(enabled: boolean): void {
  autocompleteEnabledFlag = enabled;
}

interface CppSnippetItem {
  label: string;
  insertText: string;
  detail: string;
  kind: 'keyword' | 'function' | 'snippet' | 'class' | 'constant';
  isSnippet?: boolean;
}

const CPP_COMPLETION_ITEMS: CppSnippetItem[] = [
  { label: '#include <bits/stdc++.h>', insertText: '#include <bits/stdc++.h>', detail: 'GNU C++ Standard Library', kind: 'snippet' },
  { label: '#include <iostream>', insertText: '#include <iostream>', detail: 'Input/Output stream', kind: 'snippet' },
  { label: '#include <vector>', insertText: '#include <vector>', detail: 'Dynamic array container', kind: 'snippet' },
  { label: '#include <algorithm>', insertText: '#include <algorithm>', detail: 'STL algorithms (sort, lower_bound...)', kind: 'snippet' },
  { label: '#include <string>', insertText: '#include <string>', detail: 'std::string header', kind: 'snippet' },
  { label: '#include <cmath>', insertText: '#include <cmath>', detail: 'Math functions', kind: 'snippet' },
  { label: '#include <map>', insertText: '#include <map>', detail: 'Ordered map container', kind: 'snippet' },
  { label: '#include <set>', insertText: '#include <set>', detail: 'Ordered set container', kind: 'snippet' },
  { label: '#include <queue>', insertText: '#include <queue>', detail: 'queue & priority_queue', kind: 'snippet' },
  { label: '#include <stack>', insertText: '#include <stack>', detail: 'LIFO stack container', kind: 'snippet' },
  { label: '#include <iomanip>', insertText: '#include <iomanip>', detail: 'setprecision, fixed', kind: 'snippet' },
  { label: 'using namespace std;', insertText: 'using namespace std;', detail: 'Standard namespace', kind: 'keyword' },
  { label: 'fastio', insertText: 'ios::sync_with_stdio(false);\ncin.tie(nullptr);', detail: 'Fast C++ I/O setup', kind: 'snippet' },
  { label: 'long long', insertText: 'long long', detail: '64-bit signed integer', kind: 'keyword' },
  { label: 'vector', insertText: 'vector<${1:int}> ${2:a};', detail: 'std::vector<T>', kind: 'class', isSnippet: true },
  { label: 'pair', insertText: 'pair<${1:int}, ${2:int}>', detail: 'std::pair<T1, T2>', kind: 'class', isSnippet: true },
  { label: 'string', insertText: 'string', detail: 'std::string', kind: 'class' },
  { label: 'map', insertText: 'map<${1:int}, ${2:int}> ${3:mp};', detail: 'std::map<K, V>', kind: 'class', isSnippet: true },
  { label: 'unordered_map', insertText: 'unordered_map<${1:int}, ${2:int}> ${3:mp};', detail: 'std::unordered_map<K, V>', kind: 'class', isSnippet: true },
  { label: 'set', insertText: 'set<${1:int}> ${2:st};', detail: 'std::set<T>', kind: 'class', isSnippet: true },
  { label: 'multiset', insertText: 'multiset<${1:int}> ${2:ms};', detail: 'std::multiset<T>', kind: 'class', isSnippet: true },
  { label: 'queue', insertText: 'queue<${1:int}> ${2:q};', detail: 'std::queue<T>', kind: 'class', isSnippet: true },
  { label: 'priority_queue', insertText: 'priority_queue<${1:int}> ${2:pq};', detail: 'Max-heap priority queue', kind: 'class', isSnippet: true },
  { label: 'stack', insertText: 'stack<${1:int}> ${2:st};', detail: 'std::stack<T>', kind: 'class', isSnippet: true },
  { label: 'deque', insertText: 'deque<${1:int}> ${2:dq};', detail: 'Double-ended queue', kind: 'class', isSnippet: true },
  { label: 'sort', insertText: 'sort(${1:a}.begin(), ${1:a}.end());', detail: 'std::sort(first, last)', kind: 'function', isSnippet: true },
  { label: 'reverse', insertText: 'reverse(${1:a}.begin(), ${1:a}.end());', detail: 'std::reverse(first, last)', kind: 'function', isSnippet: true },
  { label: 'lower_bound', insertText: 'lower_bound(${1:a}.begin(), ${1:a}.end(), ${2:x})', detail: 'First element >= x', kind: 'function', isSnippet: true },
  { label: 'upper_bound', insertText: 'upper_bound(${1:a}.begin(), ${1:a}.end(), ${2:x})', detail: 'First element > x', kind: 'function', isSnippet: true },
  { label: 'binary_search', insertText: 'binary_search(${1:a}.begin(), ${1:a}.end(), ${2:x})', detail: 'Check if x exists in sorted range', kind: 'function', isSnippet: true },
  { label: 'next_permutation', insertText: 'next_permutation(${1:a}.begin(), ${1:a}.end())', detail: 'Next lexicographical permutation', kind: 'function', isSnippet: true },
  { label: 'max_element', insertText: 'max_element(${1:a}.begin(), ${1:a}.end())', detail: 'Iterator to max element', kind: 'function', isSnippet: true },
  { label: 'min_element', insertText: 'min_element(${1:a}.begin(), ${1:a}.end())', detail: 'Iterator to min element', kind: 'function', isSnippet: true },
  { label: 'accumulate', insertText: 'accumulate(${1:a}.begin(), ${1:a}.end(), ${2:0LL})', detail: 'Sum of range', kind: 'function', isSnippet: true },
  { label: 'push_back', insertText: 'push_back(${1:val})', detail: 'Append element to vector/deque', kind: 'function', isSnippet: true },
  { label: 'emplace_back', insertText: 'emplace_back(${1:val})', detail: 'Construct element in-place at back', kind: 'function', isSnippet: true },
  { label: 'pop_back', insertText: 'pop_back()', detail: 'Remove last element', kind: 'function' },
  { label: 'getline', insertText: 'getline(cin, ${1:s});', detail: 'Read full line into string', kind: 'function', isSnippet: true },
  { label: 'memset', insertText: 'memset(${1:arr}, ${2:0}, sizeof(${1:arr}));', detail: 'Fill memory block', kind: 'function', isSnippet: true },
  { label: 'fill', insertText: 'fill(${1:a}.begin(), ${1:a}.end(), ${2:0});', detail: 'Fill range with value', kind: 'function', isSnippet: true },
  { label: 'gcd', insertText: 'gcd(${1:a}, ${2:b})', detail: 'Greatest common divisor (C++17)', kind: 'function', isSnippet: true },
  { label: 'lcm', insertText: 'lcm(${1:a}, ${2:b})', detail: 'Least common multiple (C++17)', kind: 'function', isSnippet: true },
  { label: 'min', insertText: 'min(${1:a}, ${2:b})', detail: 'Minimum of two values', kind: 'function', isSnippet: true },
  { label: 'max', insertText: 'max(${1:a}, ${2:b})', detail: 'Maximum of two values', kind: 'function', isSnippet: true },
  { label: 'swap', insertText: 'swap(${1:a}, ${2:b});', detail: 'Swap two values', kind: 'function', isSnippet: true },
  { label: 'abs', insertText: 'abs(${1:x})', detail: 'Absolute value', kind: 'function', isSnippet: true },
  { label: 'sqrt', insertText: 'sqrt(${1:x})', detail: 'Square root', kind: 'function', isSnippet: true },
  { label: 'pow', insertText: 'pow(${1:base}, ${2:exp})', detail: 'Power function', kind: 'function', isSnippet: true },
  { label: 'setprecision', insertText: 'fixed << setprecision(${1:2})', detail: 'Format floating-point precision', kind: 'snippet', isSnippet: true },
  { label: 'INT_MAX', insertText: 'INT_MAX', detail: 'Maximum 32-bit int (2147483647)', kind: 'constant' },
  { label: 'INT_MIN', insertText: 'INT_MIN', detail: 'Minimum 32-bit int (-2147483648)', kind: 'constant' },
  { label: 'LLONG_MAX', insertText: 'LLONG_MAX', detail: 'Maximum 64-bit long long', kind: 'constant' },
  { label: 'fori', insertText: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ++${1:i}) {\n    $0\n}', detail: 'For loop (0..n-1)', kind: 'snippet', isSnippet: true },
];

export function registerCppCompletionProvider(monaco: Monaco): void {
  if (providerRegistered) return;
  providerRegistered = true;

  monaco.languages.registerCompletionItemProvider('cpp', {
    provideCompletionItems: (model: any, position: any) => {
      if (!autocompleteEnabledFlag) {
        return { suggestions: [] };
      }
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const kindMap = {
        keyword: monaco.languages.CompletionItemKind.Keyword,
        function: monaco.languages.CompletionItemKind.Function,
        snippet: monaco.languages.CompletionItemKind.Snippet,
        class: monaco.languages.CompletionItemKind.Class,
        constant: monaco.languages.CompletionItemKind.Constant,
      };
      return {
        suggestions: CPP_COMPLETION_ITEMS.map((item) => ({
          label: item.label,
          kind: kindMap[item.kind],
          detail: item.detail,
          insertText: item.insertText,
          insertTextRules: item.isSnippet
            ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
            : undefined,
          range,
        })),
      };
    },
  });
}
