#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

#include "HypergraphMatcher.hpp"
#include "HypergraphSubstitutionSystem.hpp"
#include "Rule.hpp"

namespace {
using SetReplace::Atom;
using SetReplace::AtomsVector;
using SetReplace::Event;
using SetReplace::EventSelectionFunction;
using SetReplace::HypergraphMatcher;
using SetReplace::HypergraphSubstitutionSystem;
using SetReplace::Rule;

constexpr const char* kUpstream = "3249e17801931fdd24e3a9f6269443b86d5479ac";

void jsonString(const std::string& value) {
  std::cout << '"';
  for (const unsigned char c : value) {
    if (c == '"' || c == '\\') std::cout << '\\' << static_cast<char>(c);
    else if (c == '\n') std::cout << "\\n";
    else if (c == '\r') std::cout << "\\r";
    else if (c == '\t') std::cout << "\\t";
    else std::cout << static_cast<char>(c);
  }
  std::cout << '"';
}

template <typename T>
void jsonNumbers(const std::vector<T>& values) {
  std::cout << '[';
  for (size_t i = 0; i < values.size(); ++i) {
    if (i) std::cout << ',';
    std::cout << values[i];
  }
  std::cout << ']';
}

void jsonTokens(const std::vector<AtomsVector>& tokens) {
  std::cout << '[';
  for (size_t i = 0; i < tokens.size(); ++i) {
    if (i) std::cout << ',';
    jsonNumbers(tokens[i]);
  }
  std::cout << ']';
}

void jsonRules(const std::vector<Rule>& rules) {
  std::cout << '[';
  for (size_t i = 0; i < rules.size(); ++i) {
    if (i) std::cout << ',';
    std::cout << "{\"inputs\":";
    jsonTokens(rules[i].inputs);
    std::cout << ",\"outputs\":";
    jsonTokens(rules[i].outputs);
    std::cout << '}';
  }
  std::cout << ']';
}

HypergraphMatcher::OrderingSpec ordering(
    HypergraphMatcher::OrderingDirection direction) {
  return {{HypergraphMatcher::OrderingFunction::RuleIndex, direction}};
}

std::vector<Rule> eraseRules(bool carry) {
  return {
      {{{100, -1}}, {{101, carry ? -1 : 1}}, EventSelectionFunction::All},
      {{{101, -1}}, {{102, -1}}, EventSelectionFunction::All},
      {{{102, -1}}, {{103, -1}}, EventSelectionFunction::All},
      {{{103, -1}}, {{104, -1}}, EventSelectionFunction::All},
  };
}

std::vector<Rule> joinRules() {
  return {
      {{{10, -1}}, {{10, -1, -1}}, EventSelectionFunction::All},
      {{{20, -1}}, {{20, -1, -1}}, EventSelectionFunction::All},
      {{{10, -1, -1}, {20, -1, -1}}, {{-1, -1, -1}},
       EventSelectionFunction::All},
  };
}

std::vector<Rule> reversibleRules() {
  std::vector<Rule> rules;
  for (const Atom x : {0, 1}) {
    for (const Atom y : {0, 1}) {
      rules.push_back({{{10 + x, 20 + y}},
                       {{10 + (x ^ y), 20 + y}},
                       EventSelectionFunction::All});
    }
  }
  return rules;
}

void jsonRun(const std::string& id, const std::vector<AtomsVector>& initial,
             const std::vector<Rule>& rules,
             HypergraphMatcher::OrderingDirection direction,
             int64_t maximumEvents) {
  HypergraphSubstitutionSystem system(
      rules, initial, 1, ordering(direction),
      HypergraphMatcher::EventDeduplication::None, 0);
  HypergraphSubstitutionSystem::StepSpecification steps;
  steps.maxEvents = maximumEvents;
  const int64_t replacements = system.replace(steps, [] { return false; });

  std::cout << "{\"id\":";
  jsonString(id);
  std::cout << ",\"initial\":";
  jsonTokens(initial);
  std::cout << ",\"rules\":";
  jsonRules(rules);
  std::cout << ",\"maximumEvents\":" << maximumEvents;
  std::cout << ",\"replacements\":" << replacements;
  std::cout << ",\"ordering\":";
  jsonString(direction == HypergraphMatcher::OrderingDirection::Normal
                 ? "RuleIndexAscending" : "RuleIndexDescending");
  std::cout << ",\"tokens\":";
  // SetReplace's tokens() exposes every token ever created, including tokens
  // consumed by later events. It is an occurrence history, not the final state.
  jsonTokens(system.tokens());
  std::cout << ",\"events\":[";
  const std::vector<Event>& events = system.events();
  for (size_t i = 0; i < events.size(); ++i) {
    if (i) std::cout << ',';
    const Event& event = events[i];
    std::cout << "{\"id\":" << i << ",\"rule\":" << event.rule;
    std::cout << ",\"inputs\":";
    jsonNumbers(event.inputTokens);
    std::cout << ",\"outputs\":";
    jsonNumbers(event.outputTokens);
    std::cout << ",\"generation\":" << event.generation << '}';
  }
  std::cout << "]}";
}
}  // namespace

int main(int argc, char* argv[]) {
  const bool includeReversible = argc == 2 &&
      std::string(argv[1]) == "--reversible";
  if (argc != 1 && !includeReversible) {
    std::cerr << "Usage: run [--reversible]\n";
    return 2;
  }
  const std::vector<AtomsVector> erase7 = {{100, 7}, {200, 200}};
  const std::vector<AtomsVector> erase8 = {{100, 8}, {200, 200}};
  const std::vector<AtomsVector> join = {{10, 1}, {20, 1}};
  std::cout << "{\"upstream\":";
  jsonString(kUpstream);
  std::cout << ",\"runs\":[";
  if (includeReversible) {
    for (const Atom x : {0, 1}) {
      for (const Atom y : {0, 1}) {
        if (x != 0 || y != 0) std::cout << ',';
        jsonRun("reversible-" + std::to_string(x) + std::to_string(y),
                {{10 + x, 20 + y}}, reversibleRules(),
                HypergraphMatcher::OrderingDirection::Normal, 2);
      }
    }
    std::cout << "]}\n";
    return 0;
  }
  jsonRun("erase-7", erase7, eraseRules(false),
          HypergraphMatcher::OrderingDirection::Normal, 4);
  std::cout << ',';
  jsonRun("erase-8", erase8, eraseRules(false),
          HypergraphMatcher::OrderingDirection::Normal, 4);
  std::cout << ',';
  jsonRun("carry-7", erase7, eraseRules(true),
          HypergraphMatcher::OrderingDirection::Normal, 4);
  std::cout << ',';
  jsonRun("carry-8", erase8, eraseRules(true),
          HypergraphMatcher::OrderingDirection::Normal, 4);
  std::cout << ',';
  jsonRun("join-forward", join, joinRules(),
          HypergraphMatcher::OrderingDirection::Normal, 3);
  std::cout << ',';
  jsonRun("join-reverse", join, joinRules(),
          HypergraphMatcher::OrderingDirection::Reverse, 3);
  std::cout << ',';
  jsonRun("shape-loop", {{7, 7}},
          {{{{-1, -2}}, {{-1, -1, -1}}, EventSelectionFunction::All}},
          HypergraphMatcher::OrderingDirection::Normal, 1);
  std::cout << ',';
  jsonRun("shape-edge", {{7, 8}},
          {{{{-1, -2}}, {{-1, -1, -1}}, EventSelectionFunction::All}},
          HypergraphMatcher::OrderingDirection::Normal, 1);
  std::cout << "]}\n";
}
